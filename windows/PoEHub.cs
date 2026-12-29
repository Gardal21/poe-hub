// PoE Hub.exe: opens the hub on Windows without a console window. It runs scripts/start.mjs, shows how far it is, then
// stays next to the clock. Started outside the hub's folder it first downloads the hub.
// scripts/exe.mjs compiles it on each computer with the compiler that comes with Windows, which stops at C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("PoE Hub")]
[assembly: AssemblyProduct("PoE Hub")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Program
{
    [STAThread]
    static void Main()
    {
        bool first;
        using (new Mutex(true, "PoE Hub", out first))
        using (var again = new EventWaitHandle(false, EventResetMode.AutoReset, "PoE Hub again"))
        {
            // a second double click only brings up the hub that is already open
            if (!first) { again.Set(); return; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Launcher(again));
        }
    }
}

class Launcher : Form
{
    const string Repo = "https://github.com/Gardal21/poe-hub.git", Exe = "PoE Hub.exe";
    const int Node = 24;

    readonly Label status = new Label { Dock = DockStyle.Top, Height = 58, Padding = new Padding(14, 14, 14, 0), Font = new Font("Segoe UI", 10.5f) };
    readonly ProgressBar bar = new ProgressBar { Dock = DockStyle.Top, Height = 4, Style = ProgressBarStyle.Marquee, MarqueeAnimationSpeed = 25 };
    readonly TextBox log = new TextBox { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, BorderStyle = BorderStyle.None, BackColor = Color.FromArgb(10, 13, 14), ForeColor = Color.FromArgb(150, 160, 160), Font = new Font("Consolas", 9f), TabStop = false };
    readonly Button copy = new Button { Dock = DockStyle.Bottom, Height = 36, FlatStyle = FlatStyle.Flat, Visible = false };
    readonly NotifyIcon tray = new NotifyIcon();
    readonly EventWaitHandle again;
    bool english = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName != "it", failed, leaving, installed;
    string root, url;
    /// <summary>What is running now: Git while it downloads the hub, then the hub.</summary>
    Process child;

    public Launcher(EventWaitHandle again)
    {
        this.again = again;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "PoE Hub";
        ClientSize = new Size(520, 240);
        MinimumSize = new Size(360, 200);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(18, 23, 24);
        ForeColor = Color.FromArgb(232, 236, 236);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var frame = new Panel { Dock = DockStyle.Fill, Padding = new Padding(14, 12, 8, 12), BackColor = log.BackColor };
        frame.Controls.Add(log);
        Controls.AddRange(new Control[] { frame, copy, bar, status });
        copy.Click += delegate { Clipboard.SetText(status.Text + "\r\n" + log.Text); };
        tray.Icon = Icon;
        tray.Text = "PoE Hub";
        tray.DoubleClick += delegate { Open(); };
        Words();
        Tell(Say("Avvio l'hub…", "Starting the hub…"));
    }

    string Say(string it, string en) { return english ? en : it; }

    void Words()
    {
        copy.Text = Say("Copia i messaggi", "Copy the messages");
        var menu = new ContextMenuStrip();
        menu.Items.Add(Say("Apri l'hub", "Open the hub"), null, delegate { Open(); });
        menu.Items.Add(Say("Metti l'icona sul desktop", "Put the icon on the desktop"), null, delegate { Shortcut(); });
        menu.Items.Add(Say("Messaggi", "Messages"), null, delegate { Bring(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(Say("Chiudi l'hub", "Close the hub"), null, delegate { Quit(); });
        menu.Items[0].Font = new Font(menu.Font, FontStyle.Bold);
        tray.ContextMenuStrip = menu;
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        tray.Visible = true;
        ThreadPool.RegisterWaitForSingleObject(again, delegate { UI(Open); }, null, Timeout.Infinite, false);
        new Thread(Work) { IsBackground = true }.Start();
    }

    /// <summary>The cross hides the window: the hub stays next to the clock until it is closed from there.</summary>
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing && !failed && !leaving) { e.Cancel = true; Hide(); return; }
        tray.Visible = false;
        Stop();
        base.OnFormClosing(e);
    }

    void UI(Action a) { if (IsHandleCreated && !IsDisposed) BeginInvoke(a); }
    bool Ask(string text) { return (bool)Invoke(new Func<bool>(() => MessageBox.Show(this, text, "PoE Hub", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) == DialogResult.OK)); }
    void Tell(string text) { status.Text = text; }
    void Bring() { Show(); WindowState = FormWindowState.Normal; Activate(); }
    void Quit() { leaving = true; Close(); }
    void Open() { if (url == null) Bring(); else Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }

    void Fail(string text)
    {
        UI(delegate { failed = true; bar.Visible = false; copy.Visible = true; Tell(text); Bring(); });
    }

    void Work()
    {
        try
        {
            root = Path.GetDirectoryName(Application.ExecutablePath);
            var home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "PoE Hub");
            if (!IsHub(root)) { installed = !IsHub(home); root = home; }
            if (installed && !Ask(Say("Scarico PoE Hub in " + home + " e metto l'icona sul desktop?", "Download PoE Hub to " + home + " and put its icon on the desktop?"))) { UI(Quit); return; }
            if (!Tools()) return;
            if (installed)
            {
                UI(delegate { Tell(Say("Scarico l'hub…", "Downloading the hub…")); });
                if (Run(Find("git"), "clone " + Repo + " \"" + root + "\"", Path.GetDirectoryName(root)) != 0) { Fail(Say("Non riesco a scaricare l'hub.", "The hub could not be downloaded.")); return; }
            }
            var code = Run(Find("node"), "scripts\\start.mjs".Replace('\\', Path.DirectorySeparatorChar), root);
            if (leaving) return;
            if (url != null) Fail(Say("L'hub si è chiuso da solo. Riaprilo.", "The hub closed by itself. Open it again."));
            else if (code != 0) Fail(Say("L'hub non si è avviato.", "The hub did not start."));
            else UI(Quit); // it was already open: start.mjs has shown it in the browser
        }
        catch (Exception e) { if (!leaving) Fail(e.Message); }
    }

    static bool IsHub(string dir) { return File.Exists(Path.Combine(dir, "scripts", "start.mjs")); }

    /// <summary>Node.js and Git. When they are missing, winget, the installer that comes with Windows, gets them from their makers.</summary>
    bool Tools()
    {
        bool node = Recent(), git = Find("git") != null;
        if (node && git) return true;
        var names = string.Join(Say(" e ", " and "), new[] { node ? null : "Node.js", git ? null : "Git" }.Where(s => s != null));
        if (Ask(Say("Per funzionare l'hub usa " + names + ", che su questo computer manca o è troppo vecchio. Lo installo?\n\nSi apre una finestra di Windows che può chiederti conferma.", "The hub needs " + names + ", which is missing or too old on this computer. Install it?\n\nA Windows window opens and may ask you to confirm.")))
        {
            UI(delegate { Tell(Say("Installo " + names + "…", "Installing " + names + "…")); });
            try
            {
                if (!node) Winget("OpenJS.NodeJS.LTS");
                if (!git) Winget("Git.Git");
            }
            catch (System.ComponentModel.Win32Exception) { } // no winget here
            node = Recent();
            git = Find("git") != null;
        }
        if (node && (git || !installed)) return true; // without Git the hub works, it only cannot update itself
        var site = node ? "https://git-scm.com" : "https://nodejs.org";
        Fail(Say("Installa " + (node ? "Git" : "Node.js " + Node + " o superiore") + " da " + site + ", poi riapri PoE Hub.", "Install " + (node ? "Git" : "Node.js " + Node + " or later") + " from " + site + ", then open PoE Hub again."));
        return false;
    }

    static void Winget(string id)
    {
        using (var p = Process.Start(new ProcessStartInfo("winget", "install --exact --id " + id + " --source winget") { UseShellExecute = false })) p.WaitForExit();
    }

    static bool Recent()
    {
        var node = Find("node");
        if (node == null) return false;
        using (var p = Process.Start(new ProcessStartInfo(node, "--version") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true }))
        {
            var m = Regex.Match(p.StandardOutput.ReadToEnd(), @"^v(\d+)\.");
            return m.Success && int.Parse(m.Groups[1].Value) >= Node;
        }
    }

    /// <summary>Looks where Windows says now: what has just been installed is not in the PATH this program started with.</summary>
    static string Find(string name)
    {
        var files = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var dirs = new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.Machine, EnvironmentVariableTarget.User }
            .SelectMany(t => (Environment.GetEnvironmentVariable("Path", t) ?? Environment.GetEnvironmentVariable("PATH", t) ?? "").Split(Path.PathSeparator))
            .Concat(new[] { Path.Combine(files, "nodejs"), Path.Combine(files, "Git", "cmd") });
        foreach (var dir in dirs)
        {
            try { var f = Path.Combine(dir.Trim().Trim('"'), name + ".exe"); if (Path.IsPathRooted(f) && File.Exists(f)) return f; }
            catch (ArgumentException) { } // not a path
        }
        return null;
    }

    int Run(string file, string args, string dir)
    {
        var start = new ProcessStartInfo(file, args)
        {
            WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        // start.mjs closes the hub when this program goes away, even if it is stopped by force
        start.EnvironmentVariables["HUB_LAUNCHER"] = "1";
        // nobody could see the question
        start.EnvironmentVariables["GIT_TERMINAL_PROMPT"] = "0";
        // the tools just installed, for the hub too
        var path = start.EnvironmentVariables["Path"] ?? "";
        foreach (var tool in new[] { Find("node"), Find("git") }) if (tool != null && !path.Split(Path.PathSeparator).Contains(Path.GetDirectoryName(tool))) path += Path.PathSeparator + Path.GetDirectoryName(tool);
        start.EnvironmentVariables["Path"] = path;
        using (var p = new Process { StartInfo = start })
        {
            p.OutputDataReceived += (s, e) => Line(e.Data);
            p.ErrorDataReceived += (s, e) => Line(e.Data);
            p.Start();
            child = p;
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            p.WaitForExit();
            child = null;
            return p.ExitCode;
        }
    }

    void Line(string line)
    {
        if (string.IsNullOrWhiteSpace(line)) return;
        UI(delegate
        {
            // the language chosen in the hub, which wins over that of Windows
            if (line == "[it]" || line == "[en]") { english = line == "[en]"; Words(); if (url == null) Tell(Say("Avvio l'hub…", "Starting the hub…")); return; }
            log.AppendText((log.TextLength > 0 ? "\r\n" : "") + line);
            var open = Regex.Match(line, @"^PoE Hub: (http://localhost:\d+)$");
            if (open.Success) Ready(open.Groups[1].Value);
        });
    }

    void Ready(string address)
    {
        url = address;
        bar.Visible = false;
        Tell(Say("L'hub è aperto. Per chiuderlo: tasto destro sulla sua icona accanto all'orologio, o sotto la freccetta ^.", "The hub is open. To close it, right-click its icon next to the clock, or under the ^ arrow."));
        Hide();
        if (installed) Shortcut();
        var seen = Path.Combine(root, "data", "tray");
        if (File.Exists(seen)) return;
        tray.ShowBalloonTip(8000, "PoE Hub", status.Text, ToolTipIcon.None);
        try { File.WriteAllText(seen, ""); } catch (IOException) { }
    }

    void Shortcut()
    {
        try
        {
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            var link = shell.CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "PoE Hub.lnk"));
            link.TargetPath = Path.Combine(root, Exe);
            link.WorkingDirectory = root;
            link.Save();
        }
        catch (Exception e) { MessageBox.Show(this, e.Message, "PoE Hub"); }
    }

    /// <summary>The hub with everything it has started: the calculation engines, or Git and npm during an update.</summary>
    void Stop()
    {
        var p = child;
        if (p == null) return;
        try
        {
            using (var kill = Process.Start(new ProcessStartInfo("taskkill", "/PID " + p.Id + " /T /F") { UseShellExecute = false, CreateNoWindow = true })) kill.WaitForExit(5000);
        }
        catch (Exception) { } // it has just closed by itself
    }
}
