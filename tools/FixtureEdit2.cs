using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public static class FixtureEdit2 {
    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [STAThread]
    public static void Main(string[] args) {
        int seconds = 25;
        if (args.Length > 0) int.TryParse(args[0], out seconds);
        var form = new Form {
            FormBorderStyle = FormBorderStyle.None,
            StartPosition = FormStartPosition.Manual,
            Location = new Point(80, 80),
            Size = new Size(430, 200),
            ShowInTaskbar = false,
            Text = "sel-fixture"
        };
        var tb = new TextBox {
            Multiline = true,
            Size = new Size(400, 60),
            Location = new Point(8, 8),
            Text = "Plain EDIT control text, selection set by EM_SETSEL."
        };
        var rt = new RichTextBox {
            Multiline = true,
            Size = new Size(400, 60),
            Location = new Point(8, 80),
            Text = "RichEdit control text, also selected by EM_SETSEL."
        };
        form.Controls.Add(tb);
        form.Controls.Add(rt);
        form.Shown += delegate {
            // EM_SETSEL = 0x00B1; wParam = start, lParam = end (character indexes of the control)
            SendMessage(tb.Handle, 0x00B1, (IntPtr)0, (IntPtr)13);
            SendMessage(rt.Handle, 0x00B1, (IntPtr)0, (IntPtr)13);
            Console.Out.WriteLine("fixture-ready pid=" + System.Diagnostics.Process.GetCurrentProcess().Id);
            Console.Out.Flush();
        };
        var close = new System.Windows.Forms.Timer { Interval = Math.Max(5, seconds) * 1000 };
        close.Tick += delegate { Application.Exit(); };
        close.Start();
        Application.Run(form);
    }
}
