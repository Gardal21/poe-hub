/** What the installation of Path of Building stumbled on, in words that say what to do about it. */
export function explain(e: { code?: unknown; path?: string; stderr?: string; stdout?: string; message: string }): string {
  if (e.code === 'ENOENT' && e.path === 'git') return 'Serve Git: installalo da https://git-scm.com, poi chiudi l\'hub e riapri start.cmd.'
  if (e.code === 'ENOENT' && /csc\.exe$/.test(e.path ?? '')) return 'Manca .NET Framework 4, che di solito è già in Windows: attivalo da «Attiva o disattiva funzionalità di Windows», poi riprova.'
  const said = `${e.stderr || e.stdout || e.message}`.trim(), all = `${said}\n${e.message}`
  if (/ENOSPC|no space left|not enough space/i.test(all)) return 'Il disco è pieno: libera un po\' di spazio e riprova.'
  if (/resolve host|failed to connect|couldn't connect|timed out|too slow|early eof|rpc failed|connection (was )?reset|disconnect|fetch failed|aborted due to timeout/i.test(all)) return 'GitHub non risponde: controlla la connessione e riprova.'
  return said.split('\n').pop()!.trim()
}
