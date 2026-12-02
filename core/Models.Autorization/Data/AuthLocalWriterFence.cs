using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Models.Autorization.Data;

/// <summary>Opt-in Linux/Windows local writer exclusion for cooperating processes on the
/// same host and stable pre-provisioned file. Not a distributed lease or proof
/// that an unguarded/legacy process, external writer or privileged operator stopped.</summary>
public static class AuthLocalWriterFence
{
    public const string Denied="Local Auth writer fence denied.";
    private const int LockExclusive=2;
    private const int LockNonBlocking=4;

    [DllImport("libc",EntryPoint="flock",SetLastError=true)]
    private static extern int Flock(int fd,int operation);

    // Linux UAPI constants: x86-64 and AArch64 have different O_NOFOLLOW.
    // statx has a fixed 256-byte layout on both ABIs, unlike struct stat.
    private const int OPath=0x200000,OClOExec=0x80000,ONonBlock=0x800;
    private const int AtEmptyPath=0x1000;
    private const uint StatxType=1;
    private const ushort FileTypeMask=0xf000,RegularFile=0x8000;
    [StructLayout(LayoutKind.Explicit,Size=256)]
    private struct StatxInfo
    {
        [FieldOffset(0)] public uint Mask;
        [FieldOffset(28)] public ushort Mode;
    }

    [DllImport("libc",EntryPoint="open",SetLastError=true)]
    private static extern int Open([MarshalAs(UnmanagedType.LPUTF8Str)] string path,int flags);

    [DllImport("libc",EntryPoint="statx",SetLastError=true)]
    private static extern int Statx(int fd,[MarshalAs(UnmanagedType.LPUTF8Str)] string path,
        int flags,uint mask,out StatxInfo info);

    private static SafeFileHandle OpenHandle(string path,int flags)
    {
        var fd=Open(path,flags);
        if(fd<0)throw new InvalidOperationException(Denied);
        return new SafeFileHandle((IntPtr)fd,ownsHandle:true);
    }

    private static void RequireRegular(SafeFileHandle handle)
    {
        if(Statx(handle.DangerousGetHandle().ToInt32(),"",AtEmptyPath,StatxType,out var info)!=0||
            (info.Mask&StatxType)==0||(info.Mode&FileTypeMask)!=RegularFile)
            throw new InvalidOperationException(Denied);
    }

    private static SafeFileHandle AcquireLinux(string full)
    {
        var noFollow=RuntimeInformation.ProcessArchitecture switch
        {
            Architecture.X64=>0x20000,
            Architecture.Arm64=>0x8000,
            _=>throw new InvalidOperationException(Denied)
        };
        // O_PATH does not open a FIFO or device for I/O. Inspect the pinned
        // inode first; reopen that exact inode via procfs rather than its path.
        // A missing procfs/statx or unsupported ABI fails closed.
        using var pinned=OpenHandle(full,OPath|noFollow|OClOExec);
        RequireRegular(pinned);
        SafeFileHandle? held=null;
        try
        {
            held=OpenHandle("/proc/self/fd/"+pinned.DangerousGetHandle().ToInt32().ToString(
                System.Globalization.CultureInfo.InvariantCulture),ONonBlock|OClOExec);
            RequireRegular(held);
            if(Flock(held.DangerousGetHandle().ToInt32(),LockExclusive|LockNonBlocking)!=0)
                throw new InvalidOperationException(Denied);
            var result=held;
            held=null;
            return result;
        }
        finally{held?.Dispose();}
    }

    /// <summary>Open an existing trusted local lock file without creating,
    /// truncating, replacing or deleting it. Keep the handle for the entire
    /// writer lifetime. The independent durable authority window is still required.</summary>
    public static IDisposable Acquire(string? path)
    {
        if((!OperatingSystem.IsLinux()&&!OperatingSystem.IsWindows())||string.IsNullOrWhiteSpace(path)||!Path.IsPathFullyQualified(path))
            throw new InvalidOperationException(Denied);
        FileStream? stream=null;
        try
        {
            var full=Path.GetFullPath(path);
            if(OperatingSystem.IsWindows())
            {
                // Refuse UNC, device namespace, alternate streams and nonlocal volumes.
                var root=Path.GetPathRoot(full);
                if(root is null||root.Length!=3||root[1]!=':'||root[2]!='\\'||
                    full.IndexOf(':',2)>=0||new DriveInfo(root).DriveType!=DriveType.Fixed)
                    throw new InvalidOperationException(Denied);
            }
            var attributes=File.GetAttributes(full);
            if((attributes&(FileAttributes.Directory|FileAttributes.ReparsePoint|FileAttributes.Device))!=0)
                throw new InvalidOperationException(Denied);
            // The provisioning operator must protect every parent directory from
            // replacement; these attribute checks are not a TOCTOU defense.
            for(var parent=Path.GetDirectoryName(full);!string.IsNullOrEmpty(parent);parent=Path.GetDirectoryName(parent))
                if((File.GetAttributes(parent)&FileAttributes.ReparsePoint)!=0)
                    throw new InvalidOperationException(Denied);
            if(OperatingSystem.IsLinux())return AcquireLinux(full);
            // Windows denies competing opens through mandatory share modes.
            stream=new FileStream(full,FileMode.Open,FileAccess.Read,FileShare.None);
            var held=stream;
            stream=null;
            return held;
        }
        catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException or EntryPointNotFoundException or DllNotFoundException)
        {
            throw new InvalidOperationException(Denied,ex);
        }
        finally{stream?.Dispose();}
    }
}
