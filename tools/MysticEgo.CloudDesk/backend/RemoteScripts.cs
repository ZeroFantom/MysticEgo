using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

sealed partial class CloudDesk
{
    const int RemoteScriptLimit=1024*1024, RemoteOutputLimit=256*1024;
    static string RemoteQuote(string value)=>"'"+value.Replace("'","'\"'\"'")+"'";
    static string ScriptInterpreter(string name)=>Path.GetExtension(name).ToLowerInvariant() switch
    { ".sh"=>"bash", ".py"=>"python3", _=>throw new Exception("Поддерживаются только .sh и .py.") };
    static string[] ScriptArguments(JsonObject a)
    {
        if(a["arguments"] is not JsonArray array||array.Count>20)throw new Exception("Допустимо до 20 аргументов.");
        return array.Select(x=>{
            if(x is not JsonValue v||!v.TryGetValue<string>(out var arg)||arg.Length>512||arg.Any(char.IsControl))
                throw new Exception("Некорректный аргумент скрипта.");
            return arg;
        }).ToArray();
    }
    static string ScriptCommand(string interpreter,string digest,string[] args,int seconds)
    {
        // Exact selected bytes, private temporary directory, no user-supplied remote paths or shell fragments.
        const string wrapper="set -eu; umask 077; d=$(mktemp -d); trap 'rm -rf -- \"$d\"' EXIT; "+
            "base64 -d > \"$d/script\"; printf '%s  %s\\n' \"$1\" \"$d/script\" | sha256sum -c --status; "+
            "shift; limit=$1; shift; interpreter=$1; shift; cd \"$d\"; "+
            "timeout --signal=TERM --kill-after=10s \"$limit\" \"$interpreter\" \"$d/script\" \"$@\" </dev/null";
        return "bash -c "+RemoteQuote(wrapper)+" -- "+RemoteQuote(digest)+" "+RemoteQuote(seconds+"s")+" "+RemoteQuote(interpreter)+
            string.Concat(args.Select(a=>" "+RemoteQuote(a)));
    }
    async Task<object> ExecuteRemoteScript(JsonObject a,Action<string> progress)
    {
        var target=Target(a); var port=Port(a);
        if(S(a,"confirm")!="RUN_REMOTE_SCRIPT")throw new Exception("Запуск не подтверждён.");
        var name=S(a,"name");
        if(name.Length is 0 or >240||name.Any(char.IsControl)||name.Contains('/')||name.Contains('\\'))throw new Exception("Некорректное имя файла.");
        var interpreter=ScriptInterpreter(name);
        var hash=Need(a,"sha256",@"\A[a-f0-9]{64}\z");
        var encoded=S(a,"content");
        if(encoded.Length>4*((RemoteScriptLimit+2)/3))throw new Exception("Файл превышает 1 МиБ.");
        var bytes=Convert.FromBase64String(encoded);
        if(bytes.Length==0||bytes.Length>RemoteScriptLimit||!CryptographicOperations.FixedTimeEquals(SHA256.HashData(bytes),Convert.FromHexString(hash)))
            throw new Exception("Контрольная сумма файла не совпадает.");
        var args=ScriptArguments(a);
        var seconds=Num(a,"timeoutSeconds");
        if(seconds<30||seconds>1800)throw new Exception("Лимит времени: от 30 до 1800 секунд.");
        await EnsureKey();
        void Emit(string kind,string message)=>progress(JsonSerializer.Serialize(new {kind,message=Redact(message)}));
        Emit("stage","Подключение по доверенному SSH и передача файла");
        using var p=new Process{StartInfo=new ProcessStartInfo(LocalTool("ssh")){UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true}};
        foreach(var arg in SshArgs(a))p.StartInfo.ArgumentList.Add(arg);
        p.StartInfo.ArgumentList.Add(ScriptCommand(interpreter,hash,args,seconds));
        p.StartInfo.Environment["LC_ALL"]="C";
        if(!p.Start())throw new Exception("Не удалось запустить SSH.");
        using var cts=new CancellationTokenSource(TimeSpan.FromSeconds(seconds+60));
        async Task<(string Text,bool Truncated)> Drain(StreamReader reader,string kind)
        {
            var result=new StringBuilder();var buffer=new char[4096];bool truncated=false;
            int count;
            while((count=await reader.ReadAsync(buffer.AsMemory()))>0)
            {
                var take=Math.Min(count,RemoteOutputLimit-result.Length);
                if(take>0){var chunk=new string(buffer,0,take);result.Append(chunk);Emit(kind,chunk);}
                if(take<count&&!truncated){truncated=true;Emit("stage","Лимит отображения "+kind+" достигнут; выполнение продолжается.");}
            }
            return (Redact(result.ToString()),truncated);
        }
        var stdout=Drain(p.StandardOutput,"stdout");var stderr=Drain(p.StandardError,"stderr");
        bool unknown=false;
        try
        {
            await p.StandardInput.WriteAsync(encoded.AsMemory(),cts.Token);
            p.StandardInput.Close();
            Emit("stage","Файл отправлен. Ожидаем завершения удалённой команды.");
            await p.WaitForExitAsync(cts.Token);
        }
        catch(Exception e) when(e is OperationCanceledException or IOException or InvalidOperationException)
        {
            unknown=true;
            if(!p.HasExited){try{p.Kill(true);}catch(InvalidOperationException){}}
            await p.WaitForExitAsync();
        }
        var output=await stdout;var errors=await stderr;
        var code=p.ExitCode;
        // SSH 255, transport failure and timeout cannot establish remote completion.
        var state=unknown||code==255||code is 124 or 137?"unknown":code==0?"success":"failed";
        return new {target,port,name,sha256=hash,state,exitCode=unknown?(int?)null:code,
            stdout=output.Text,stderr=errors.Text,truncated=output.Truncated||errors.Truncated};
    }
    async Task<object> RemoteScriptSelftest()
    {
        if(RemoteQuote("a'b")!="'a'\"'\"'b'"||ScriptInterpreter("test.py")!="python3"||ScriptInterpreter("test.SH")!="bash")
            throw new Exception("Remote script quoting or interpreter regression.");
        var cmd=ScriptCommand("bash",new string('a',64),["$(touch /tmp/unsafe)","one two","'"],30);
        if(!cmd.Contains("'$(touch /tmp/unsafe)'")||!cmd.Contains("'one two'")||!cmd.Contains("sha256sum -c --status")||!cmd.Contains("timeout --signal=TERM"))
            throw new Exception("Remote script command safety regression.");
        try{ScriptArguments(new JsonObject{["arguments"]=new JsonArray(JsonValue.Create("bad\narg"))});}
        catch(Exception){if(!OperatingSystem.IsLinux())return new {passed=true,localWrapper=false};
            var fixture=Encoding.UTF8.GetBytes("printf '%s\\n' \"$1\"\n");
            var digest=Convert.ToHexString(SHA256.HashData(fixture)).ToLowerInvariant();
            var literal="$(printf INJECTED)";
            var result=await Exec("bash",["-c",ScriptCommand("bash",digest,[literal],30)],input:Convert.ToBase64String(fixture),minutes:1);
            if(result!=literal)throw new Exception("Remote wrapper altered an argument.");
            try{await Exec("bash",["-c",ScriptCommand("bash",new string('0',64),[literal],30)],input:Convert.ToBase64String(fixture),minutes:1);}
            catch(Exception e) when(e.Message.StartsWith("bash: код 1",StringComparison.Ordinal)){return new {passed=true,localWrapper=true};}
            throw new Exception("Remote wrapper accepted an incorrect digest.");
        }
        throw new Exception("Control characters in arguments accepted.");
    }
}
