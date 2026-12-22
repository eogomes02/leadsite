using System;
using System.Runtime.InteropServices;

// Windows taskbar identity: https://learn.microsoft.com/windows/win32/shell/appids
public static class LeadSiteShell {
    [StructLayout(LayoutKind.Sequential)] public struct Key {
        public Guid Format; public uint Id;
        public Key(uint id) { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"); Id = id; }
    }
    [StructLayout(LayoutKind.Explicit, Size=24)] public struct Value {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Text;
    }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface Store {
        void GetCount(out uint count); void GetAt(uint index, out Key key);
        void GetValue(ref Key key, out Value value); void SetValue(ref Key key, ref Value value); void Commit();
    }
    [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid iid, out Store store);
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)] static extern int SHGetPropertyStoreFromParsingName(string path, IntPtr context, uint flags, ref Guid iid, out Store store);
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value value);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr LoadImage(IntPtr instance, string name, uint type, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback, IntPtr param);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr param, IntPtr data, uint flags, uint timeout, out IntPtr result);
    delegate bool EnumCallback(IntPtr window, IntPtr param);
    static Guid StoreId = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
    static IntPtr small, large;
    static Store ForWindow(IntPtr window) { Store store; Marshal.ThrowExceptionForHR(SHGetPropertyStoreForWindow(window, ref StoreId, out store)); return store; }
    static void Put(Store store, uint id, string text) {
        var key = new Key(id); var value = new Value { Type = 31, Text = Marshal.StringToCoTaskMemUni(text) };
        try { store.SetValue(ref key, ref value); } finally { PropVariantClear(ref value); }
    }
    static string Read(Store store, uint id) {
        var key = new Key(id); Value value; store.GetValue(ref key, out value);
        try { return value.Type == 31 ? Marshal.PtrToStringUni(value.Text) : null; } finally { PropVariantClear(ref value); }
    }
    public static void ShortcutIdentity(string path, string id) {
        Store store; Marshal.ThrowExceptionForHR(SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 2, ref StoreId, out store));
        try { Put(store, 5, id); store.Commit(); } finally { Marshal.ReleaseComObject(store); }
    }
    public static IntPtr WindowForProcess(uint processId) {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr window, IntPtr unused) { uint pid; GetWindowThreadProcessId(window, out pid); if(pid == processId && IsWindowVisible(window)) { found = window; return false; } return true; }, IntPtr.Zero);
        return found;
    }
    public static bool Activate(string id) {
        bool found = false;
        EnumWindows(delegate(IntPtr window, IntPtr unused) {
            if(!IsWindowVisible(window)) return true;
            try { var store = ForWindow(window); try { if(Read(store, 5) != id) return true; } finally { Marshal.ReleaseComObject(store); } }
            catch(COMException) { return true; }
            ShowWindow(window, 9); SetForegroundWindow(window); found = true; return false;
        }, IntPtr.Zero);
        return found;
    }
    public static void Decorate(IntPtr window, string id, string icon, string command) {
        if(small == IntPtr.Zero) small = LoadImage(IntPtr.Zero, icon, 1, 32, 32, 0x10);
        if(large == IntPtr.Zero) large = LoadImage(IntPtr.Zero, icon, 1, 256, 256, 0x10);
        if(small == IntPtr.Zero || large == IntPtr.Zero) throw new InvalidOperationException("Não foi possível carregar o ícone.");
        var store = ForWindow(window);
        try { Put(store, 2, command); Put(store, 3, icon + ",0"); Put(store, 4, "LeadSite"); Put(store, 5, id); } finally { Marshal.ReleaseComObject(store); }
        IntPtr result;
        SendMessageTimeout(window, 0x80, IntPtr.Zero, small, 2, 1000, out result);
        SendMessageTimeout(window, 0x80, new IntPtr(1), large, 2, 1000, out result);
    }
    public static string Identity(IntPtr window) { var store = ForWindow(window); try { return Read(store, 5); } finally { Marshal.ReleaseComObject(store); } }
    public static bool HasIcon(IntPtr window) { IntPtr result; SendMessageTimeout(window, 0x7f, new IntPtr(1), IntPtr.Zero, 2, 1000, out result); return result == large && large != IntPtr.Zero; }
    public static void ReleaseIcons() { if(small != IntPtr.Zero) DestroyIcon(small); if(large != IntPtr.Zero) DestroyIcon(large); small = large = IntPtr.Zero; }
}

