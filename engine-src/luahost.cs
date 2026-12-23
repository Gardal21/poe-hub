// Runs a Lua script on the LuaJIT library that ships with Path of Building, without its window.
// usage: luahost <runtime folder> <script> [args]; the working folder must be PoB's src folder.
using System;
using System.Runtime.InteropServices;

static class LuaHost
{
    const string Dll = "lua51.dll";
    const CallingConvention C = CallingConvention.Cdecl;
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetDllDirectory(string path);
    [DllImport(Dll, CallingConvention = C)] static extern IntPtr luaL_newstate();
    [DllImport(Dll, CallingConvention = C)] static extern void luaL_openlibs(IntPtr L);
    [DllImport(Dll, CallingConvention = C)] static extern int luaL_loadfile(IntPtr L, byte[] name);
    [DllImport(Dll, CallingConvention = C)] static extern int lua_pcall(IntPtr L, int nargs, int nresults, int errfunc);
    [DllImport(Dll, CallingConvention = C)] static extern IntPtr lua_tolstring(IntPtr L, int index, IntPtr len);
    [DllImport(Dll, CallingConvention = C)] static extern void lua_pushstring(IntPtr L, byte[] s);
    [DllImport(Dll, CallingConvention = C)] static extern int lua_checkstack(IntPtr L, int n);

    static byte[] Z(string s) { return System.Text.Encoding.UTF8.GetBytes(s + "\0"); }

    static int Main(string[] args)
    {
        int code = 1;
        // PoB recurses deeply on large builds: give the interpreter a roomy native stack
        var t = new System.Threading.Thread(() => code = Run(args), 64 * 1024 * 1024);
        t.Start();
        t.Join();
        return code;
    }

    static int Run(string[] args)
    {
        if (args.Length < 2 || !SetDllDirectory(args[0])) { Console.Error.WriteLine("usage: luahost <runtime folder> <script> [args]"); return 2; }
        IntPtr L = luaL_newstate();
        if (L == IntPtr.Zero) { Console.Error.WriteLine("LuaJIT: out of memory"); return 3; }
        luaL_openlibs(L);
        int rc = luaL_loadfile(L, Z(args[1]));
        if (rc == 0)
        {
            lua_checkstack(L, args.Length + 8);
            lua_pushstring(L, Z(args[0]));
            for (int i = 2; i < args.Length; i++) lua_pushstring(L, Z(args[i]));
            rc = lua_pcall(L, args.Length - 1, 0, 0);
        }
        if (rc != 0) Console.Error.WriteLine("lua: " + Marshal.PtrToStringAnsi(lua_tolstring(L, -1, IntPtr.Zero)));
        return rc;
    }
}
