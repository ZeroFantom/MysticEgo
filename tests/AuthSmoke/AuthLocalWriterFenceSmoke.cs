using System.Diagnostics;
using Models.Autorization.Data;

internal static class AuthLocalWriterFenceSmoke
{
    private static Process Start(string mode,string path)
    {
        var info=new ProcessStartInfo(Environment.GetEnvironmentVariable("DOTNET_HOST_PATH")??"dotnet")
        {
            UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
        };
        info.ArgumentList.Add(typeof(AuthLocalWriterFenceSmoke).Assembly.Location);
        info.ArgumentList.Add(mode);
        info.ArgumentList.Add(path);
        return Process.Start(info)??throw new Exception("Cannot start local fence fixture");
    }

    private static async Task ExpectExit(string mode,string path,int expected)
    {
        using var child=Start(mode,path);
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(20));
        try
        {
            await child.WaitForExitAsync(timeout.Token);
            if(child.ExitCode!=expected)
                throw new Exception("Unexpected local fence probe exit: "+child.ExitCode+" "+await child.StandardError.ReadToEndAsync(timeout.Token));
        }
        finally{if(!child.HasExited){child.Kill();await child.WaitForExitAsync();}}
    }

    public static async Task Run()
    {
        if(!OperatingSystem.IsLinux()&&!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Local fence smoke requires Linux or Windows.");
        var root=Directory.CreateTempSubdirectory("auth-local-fence-");
        try
        {
            var path=Path.Combine(root.FullName,"writer.lock");
            File.WriteAllText(path,"fixture-inode");
            using(AuthLocalWriterFence.Acquire(path))
            {
                await ExpectExit("--local-fence-probe",path,17);
                await ExpectExit("--local-fence-startup",path,17);
                if(OperatingSystem.IsWindows())
                {
                    var denied=false;
                    try{using var other=File.Open(path,FileMode.Open,FileAccess.ReadWrite,FileShare.ReadWrite);}
                    catch(IOException){denied=true;}
                    if(!denied)throw new Exception("Windows lock file was opened for writing");
                    denied=false;
                    try{File.Move(path,path+".moved");}
                    catch(IOException){denied=true;}
                    if(!denied)throw new Exception("Windows lock file was renamed");
                }
            }
            await ExpectExit("--local-fence-probe",path,0);
            using(var child=Start("--local-fence-hold",path))
            {
                using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(20));
                try
                {
                    if(await child.StandardOutput.ReadLineAsync(timeout.Token)!="held")
                        throw new Exception("Child did not hold local writer fence");
                    await ExpectExit("--local-fence-probe",path,17);
                }
                finally{if(!child.HasExited){child.Kill();await child.WaitForExitAsync();}}
            }
            // Kernel releases the local handle on process death, but the independent
            // durable authority window is deliberately NOT closed by this mechanism.
            await ExpectExit("--local-fence-probe",path,0);
            await ExpectExit("--local-fence-probe",path+".missing",17);
            if(File.Exists(path+".missing")||File.ReadAllText(path)!="fixture-inode")
                throw new Exception("Local writer fence modified a lock file");
            await ExpectExit("--local-fence-probe",root.FullName,17);
            if(OperatingSystem.IsLinux())
            {
                var link=Path.Combine(root.FullName,"link.lock");
                File.CreateSymbolicLink(link,path);
                await ExpectExit("--local-fence-probe",link,17);
                // A FIFO without a peer must be rejected, never opened for I/O.
                var fifo=Path.Combine(root.FullName,"writer.fifo");
                var mkfifo=new ProcessStartInfo("mkfifo"){UseShellExecute=false};
                mkfifo.ArgumentList.Add(fifo);
                using(var create=Process.Start(mkfifo)??throw new Exception("mkfifo failed to start"))
                {
                    using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(10));
                    try{await create.WaitForExitAsync(timeout.Token);}
                    finally{if(!create.HasExited){create.Kill();await create.WaitForExitAsync();}}
                    if(create.ExitCode!=0)throw new Exception("mkfifo failed");
                }
                await ExpectExit("--local-fence-probe",fifo,17);
                await ExpectExit("--local-fence-startup",fifo,17);
                // A socket path is not a regular lock file either.
                var socketPath=Path.Combine(root.FullName,"writer.sock");
                using(var socket=new System.Net.Sockets.Socket(System.Net.Sockets.AddressFamily.Unix,
                    System.Net.Sockets.SocketType.Stream,System.Net.Sockets.ProtocolType.Unspecified))
                {
                    socket.Bind(new System.Net.Sockets.UnixDomainSocketEndPoint(socketPath));
                    await ExpectExit("--local-fence-probe",socketPath,17);
                }
                await ExpectExit("--local-fence-probe","/dev/null",17);
                Console.WriteLine("Linux fence special-file refusal passed: FIFO without peer, actual Auth startup, socket and character device.");
            }
            if(OperatingSystem.IsWindows())
                await ExpectExit("--local-fence-probe",path+":other",17);
            Console.WriteLine("Local Auth writer fence smoke passed on "+(OperatingSystem.IsWindows()?"Windows":"Linux")+": real process exclusion, actual Program startup denial, process death, invalid path refusal. No activation.");
        }
        finally{root.Delete(true);}
    }

    public static async Task Probe(string mode,string path)
    {
        try
        {
            if(mode=="--local-fence-startup")
            {
                await Api.Auth.Program.Main([
                    "--Authorization:Recovery:GuardUserAndRoleMutations=true",
                    "--Authorization:Recovery:RequireLocalWriterFence=true",
                    "--Authorization:Recovery:LocalWriterFencePath="+path
                ]);
                throw new Exception("Actual Auth startup bypassed local fence");
            }
            using var held=AuthLocalWriterFence.Acquire(path);
            if(mode=="--local-fence-hold")
            {
                Console.WriteLine("held");
                Console.Out.Flush();
                await Console.In.ReadLineAsync();
            }
        }
        catch(InvalidOperationException e) when(e.Message==AuthLocalWriterFence.Denied)
        {Environment.ExitCode=17;}
    }
}
