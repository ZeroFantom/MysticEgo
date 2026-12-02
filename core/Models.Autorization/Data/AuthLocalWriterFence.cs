using System.Runtime.InteropServices;

namespace Models.Autorization.Data;

/// <summary>Opt-in Linux local writer exclusion for cooperating processes on the
/// same host and stable pre-provisioned inode. Not a distributed lease or proof
/// that an unguarded/legacy process, external writer or privileged operator stopped.</summary>
public static class AuthLocalWriterFence
{
    public const string Denied="Local Auth writer fence denied.";
    private const int LockExclusive=2;
    private const int LockNonBlocking=4;

    [DllImport("libc",EntryPoint="flock",SetLastError=true)]
    private static extern int Flock(int fd,int operation);

    /// <summary>Open an existing trusted local lock file without creating,
    /// truncating, replacing or deleting it. Keep the handle for the entire
    /// writer lifetime. The independent durable authority window is still required.</summary>
    public static IDisposable Acquire(string? path)
    {
        if(!OperatingSystem.IsLinux()||string.IsNullOrWhiteSpace(path)||!Path.IsPathFullyQualified(path))
            throw new InvalidOperationException(Denied);
        FileStream? stream=null;
        try
        {
            var full=Path.GetFullPath(path);
            var attributes=File.GetAttributes(full);
            if((attributes&(FileAttributes.Directory|FileAttributes.ReparsePoint))!=0)
                throw new InvalidOperationException(Denied);
            // The provisioning operator must protect every parent directory from
            // replacement; these attribute checks are not a TOCTOU defense.
            for(var parent=Path.GetDirectoryName(full);!string.IsNullOrEmpty(parent);parent=Path.GetDirectoryName(parent))
                if((File.GetAttributes(parent)&FileAttributes.ReparsePoint)!=0)
                    throw new InvalidOperationException(Denied);
            stream=new FileStream(full,FileMode.Open,FileAccess.Read,FileShare.ReadWrite);
            if(Flock(stream.SafeFileHandle.DangerousGetHandle().ToInt32(),LockExclusive|LockNonBlocking)!=0)
                throw new InvalidOperationException(Denied);
            var held=stream;
            stream=null;
            return held;
        }
        catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            throw new InvalidOperationException(Denied,ex);
        }
        finally{stream?.Dispose();}
    }
}
