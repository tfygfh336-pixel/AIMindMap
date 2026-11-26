using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class FixtureRich8 {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr LoadLibrary(string name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowEx(int exStyle, string cls, string name, int style,
        int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, string l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, IntPtr l);

    [STAThread]
    public static void Main(string[] args) {
        int seconds = 40;
        if (args.Length > 0) int.TryParse(args[0], out seconds);
        int px = -4000, py = -4000;
        if (args.Length > 2) { int.TryParse(args[1], out px); int.TryParse(args[2], out py); }
        IntPtr lib = LoadLibrary("Msftedit.dll");
        Console.WriteLine("msftedit=" + lib.ToInt64());

        var form = new Form {
            FormBorderStyle = FormBorderStyle.None,
            StartPosition = FormStartPosition.Manual,
            Location = new Point(px, py),
            Size = new Size(460, 240),
            ShowInTaskbar = false,
            Text = "sel-fixture-rich8"
        };
        form.Show();

        IntPtr h = CreateWindowEx(0, "RICHEDIT50W", "",
            0x40000000 | 0x10000000 | 0x0004 | 0x00040000,  // WS_CHILD|WS_VISIBLE|WS_VSCROLL|ES_MULTILINE
            8, 8, 440, 200, form.Handle, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        Console.WriteLine("edit=" + h.ToInt64() + " err=" + Marshal.GetLastWin32Error());
        if (h == IntPtr.Zero) { Console.Out.Flush(); return; }

        const string text = "Offscreen RichEdit8 control. Selection is set by EM_SETSEL and read through UIA TextPattern.";
        SendMessage(h, 0x000C, IntPtr.Zero, text);        // WM_SETTEXT
        SendMessage(h, 0x00B1, (IntPtr)0, (IntPtr)20);     // EM_SETSEL 0..20
        int len = (int)SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero);  // WM_GETTEXTLENGTH
        IntPtr sel = SendMessage(h, 0x00B0, IntPtr.Zero, IntPtr.Zero);    // EM_GETSEL (low word=start, high=end)
        int start = (int)(sel.ToInt64() & 0xFFFF);
        int end = (int)((sel.ToInt64() >> 16) & 0xFFFF);
        Console.WriteLine("textlen=" + len + " selsel=" + start + ".." + end);
        Console.WriteLine("fixture-ready pid=" + System.Diagnostics.Process.GetCurrentProcess().Id + " hwnd=" + form.Handle.ToInt64());
        Console.Out.Flush();

        var t = new Timer { Interval = Math.Max(10, seconds) * 1000 };
        t.Tick += delegate { Application.Exit(); };
        t.Start();
        Application.Run(form);
    }
}
