// Drives the launcher on a real Windows (see .github/workflows/windows.yml): waits for the hub, then closes it from the menu.
using System;
using System.Net;
using System.Threading;
using System.Windows.Forms;

static class Drive
{
    [STAThread]
    static int Main()
    {
        var launcher = new Launcher(new EventWaitHandle(false, EventResetMode.AutoReset));
        var opened = false;
        var started = DateTime.Now;
        var timer = new System.Windows.Forms.Timer { Interval = 1000 };
        timer.Tick += delegate
        {
            try { using (var web = new WebClient()) opened = web.DownloadString("http://localhost:" + (Environment.GetEnvironmentVariable("PORT") ?? "4790")).Contains("PoE Hub"); } catch (WebException) { }
            if (!opened && (DateTime.Now - started).TotalSeconds < 150) return;
            timer.Stop();
            foreach (ToolStripItem i in ((NotifyIcon)typeof(Launcher).GetField("tray", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance).GetValue(launcher)).ContextMenuStrip.Items) if (i.Text == "Chiudi l'hub" || i.Text == "Close the hub") { i.PerformClick(); return; }
        };
        timer.Start();
        Application.Run(launcher);
        return opened ? 0 : 1;
    }
}
