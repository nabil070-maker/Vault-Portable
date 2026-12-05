# Vault Portable

A portable, encrypted vault for Windows. Store passwords, notes, images, videos,
audio and any other file. Everything lives in one folder next to the `.exe`, and
nothing is readable without the app and your master password.

## Features

- Stores logins, secure notes and files of any type (videos stream and seek in-app)
- Everything encrypted: file contents, file names, folders, notes and passwords
- Native window, no browser and no terminal
- Folders, favorites, search, drag-and-drop import, built-in password generator
- Auto-lock when idle, clipboard auto-clear, screenshot/screen-recording block
- Optional 2FA recovery (authenticator code + recovery key)
- Brute-force slowdown after repeated wrong passwords

## Folder layout

```
Vault-Portable.exe
data/               <- hidden, created on first run
├─ core.dat         <- salt, wrapped key, settings (no secrets in plain text)
├─ index.dat        <- encrypted list of items, names, folders, notes, passwords
├─ blobs/           <- encrypted files, random names (e.g. 9f3a...c1.vlt)
└─ .runtime/        <- Chromium cache (not vault data)
```

Copy the whole folder (exe + `data`) to move or back up the vault.

## First run

1. Start `Vault-Portable.exe`.
2. Unlock with password `default`.
3. You are forced to choose a new master password (min 8 characters).

## Using it

- **Add files:** click *Add files* or drag files or folders onto the window.
- **Logins and notes:** use the *Login* and *Note* buttons.
- **Open an item:** click its card to preview, edit, move, favorite or delete.
- **Export:** inside a file item, *Export* saves a decrypted copy where you choose.
- **Lock:** *Lock now* in the sidebar, or wait for auto-lock.

## Two-factor recovery

Settings -> Two-factor recovery -> Enable 2FA.

1. Scan the QR code with any authenticator app.
2. Save the **recovery key** shown on screen. It appears only once.
3. Type the 6-digit code to confirm.

If you forget the password: lock screen -> *Forgot password?* -> enter the recovery
key and the current 6-digit code -> choose a new password.

Without 2FA enabled, a forgotten password means the data is **unrecoverable**.
That is how real encryption works.

## Build with GitHub Actions

1. Create a new GitHub repository.
2. Upload every file keeping the same folder structure (including `.github/workflows/build.yml`).
3. Push to `main`. The build starts automatically (or Actions -> *Build Vault Portable* -> *Run workflow*).
4. When the run is green, open it and download the **Vault-Portable** artifact (zip containing the exe).
5. Put the exe in any folder or USB drive and run it.

## Run locally (development)

```
npm install
npm start
```

In dev mode the `data` folder is created inside the project folder.

## Security notes

- Master key is random 256-bit; your password only wraps it (scrypt, N=2^17), so changing the password is instant.
- Files use AES-256-GCM in 1 MB authenticated chunks, with a separate key per file.
- Failed attempts are slowed down, but an offline attacker copying the folder is only limited by password strength. **Use a long passphrase.**
- Decrypted data exists only in memory while viewing. Export creates a plain copy on disk, so delete it when done.
- Deleting the original after importing is up to you. On SSDs, normal deletion is not a secure wipe.
- The portable exe unpacks itself to `%TEMP%` while running and cleans up on exit. No vault data is written there.
- Screen-capture blocking works on Windows 10 2004 and later.

## Troubleshooting

- **Windows SmartScreen warning:** the exe is unsigned. Click *More info* -> *Run anyway*.
- **Build fails on icon:** make sure `renderer/logo.svg` and `scripts/make-icon.js` exist.
- **Locked out for a few seconds:** that is the wrong-password delay; wait and retry.
- **Wrong 2FA code:** check your PC clock is correct (codes depend on time).
