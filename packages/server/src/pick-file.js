// "Browse…" for the Deadlock location. A web page can't learn the full path of a file, so the app opens the Windows file
// dialog itself, and only when the producer presses the button.
import { execFile } from 'node:child_process';

export const canBrowse = process.platform === 'win32';

const DIALOG = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = 'Choose console.log or deadlock.exe'
$dialog.Filter = 'Deadlock log or game (console.log, deadlock.exe)|console.log;deadlock.exe|Log files (*.log)|*.log'
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Write($dialog.FileName) }
`;

let open = null;

/** The file the producer picked, or null when they canceled. Pressing Browse again returns the dialog already open. */
export function pickDeadlockFile(exec = execFile) {
    if (!canBrowse) throw new Error('Browsing works on Windows only. Enter the path instead');
    open ??= new Promise((resolve, reject) => {
        exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', DIALOG], { windowsHide: true, timeout: 10 * 60_000 }, (error, stdout) => {
            if (error) reject(new Error('Windows could not open the file dialog. Enter the path instead'));
            else resolve(stdout.trim() || null);
        });
    }).finally(() => { open = null; });
    return open;
}
