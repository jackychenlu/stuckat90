<div align="center">

<h1>stuckat90 🧱</h1>

<p align="center">
  <img src="https://img.shields.io/badge/works%20with-Unity%20%C2%B7%20Godot%20%C2%B7%20other%20web%20builds-1c2620?style=for-the-badge" alt="works with: Unity · Godot · other web builds">
  <img src="https://img.shields.io/badge/knows-9%20hosts-b5342b?style=for-the-badge" alt="knows: 9 hosts">
  <img src="https://img.shields.io/badge/dependencies-none-2c7a4b?style=for-the-badge" alt="dependencies: none">
  <img src="https://img.shields.io/badge/node-20.10%2B-339933?style=for-the-badge" alt="node: 20.10+">
  <img src="https://img.shields.io/badge/license-MIT-1c2620?style=for-the-badge" alt="license: MIT">
</p>

<h3>English | <a href="README.zh-TW.md">繁體中文</a></h3>

Your web game works on your computer. You upload it, and the loading bar <b>stops near 90%</b>.<br>
Give stuckat90 the address. It tells you what is wrong and <b>which hosting setting to change</b>.

<br>

![A check of a Unity build in the terminal: the files are Brotli-compressed, but the server does not say so](docs/run.png)

</div>

## Features 🎯

- [x] **Checks a game that is online**, or the exported folder before you upload it
- [x] **Writes the fix for your host**, ready to paste, or saves the file for you
- [x] **Reads the `.wasm` file itself** to see whether the game needs threads
- [x] **Knows the hosts' own rules**, such as size limits and left-out folders
- [x] **Plays the build locally with the right headers**, so you know whether the host is to blame
- [x] **A local page** for people who don't like terminals
- [x] **Reports in English and Traditional Chinese**, or as JSON for scripts
- [x] **Sends nothing to anybody:** no cookies, no reports

## What it looks like 📺

**Before you upload.** Point it at the folder and say where it is going:

![A folder checked for GitHub Pages: two things will stop this game, the compression and the threads](docs/folder.png)

**Without a terminal.** `--serve` opens a page on your own computer with a box for the address:

![The local page: the address of the game, the problem in plain words and the headers to set](docs/page.png)

## Requirements 📦

| You need | For |
| :-- | :-- |
| Node.js 20.10 or newer | Everything |
| The address of your game, or the exported folder | The check |
| nginx, Apache or Caddy | Only the tests. A server that isn't there is skipped |

## Quick start 🚀

There is nothing else to install.

```sh
npx --allow-git=root github:jackychenlu/stuckat90 https://example.com/my-game/   # check a game
npx --allow-git=root github:jackychenlu/stuckat90 ./build --host itch             # check an export before you upload it
npx --allow-git=root github:jackychenlu/stuckat90 --serve                        # a local page with a box for the URL
```

npm 12 downloads from GitHub only with `--allow-git=root`. Older versions ignore the flag.

## The fix it gives you 🔧

When it knows the host, it prints settings you can paste. This is the same game as in the picture, served by nginx:

```
Settings to change

Put this inside the `server { }` block. If `root` or `alias` is inside a `location` block, put it in that block instead.

    location ~ \.wasm\.br$ {
        types { } default_type application/wasm;
        gzip off;
        add_header Content-Encoding br;
    }
    …
```

## Options ⚙️

| Option | What it does |
|---|---|
| `--host <name>` | Write the fix for this host: `nginx`, `apache`, `caddy`, `netlify`, `cloudflare-pages`, `vercel`, `firebase`, `github-pages`, `itch` |
| `--lang en` / `--lang zh-TW` | Language of the report |
| `--json` | Raw report for scripts |
| `--write` | With a folder: save the host's settings file next to index.html (`.htaccess`, `_headers` or `vercel.json`). An existing file is never changed |
| `--play` | With a folder: check it, then serve it on this computer with the right headers |
| `--serve --port 9090` | Port for the local page |
| `--serve --allow-private` | Let the local page check localhost and private addresses |

The exit code is 0 when nothing stops the game, 1 when something does, and 2 for wrong usage.

## How it works 🧭

```mermaid
flowchart TD
    A{"What did you give it?"} -->|address| B["Load the page<br>and its files, 40 at most"]
    A -->|folder| C["Read the files<br>and predict the host"]
    B --> D["Compare what the server says<br>with what the files are"]
    C --> D
    D --> E{"Does something<br>stop the game?"}
    E -->|yes| F["Say why, in plain words"]
    E -->|no| G["Exit code 0"]
    F --> H["Settings for your host<br>to paste or --write"]
```

## Check before you upload 📁

It finds missing files, names that differ only in upper and lower case, Git LFS pointers, and paths that break in a subfolder. It also knows some hosts' own rules: size limits on itch.io, Cloudflare Pages and GitHub Pages, and folders that GitHub Pages leaves out.

If the files are fine but the host needs settings, it prints them, and `--write` saves them for the hosts that read them from the folder.

`--play` answers the other half of the question. It serves the folder at a localhost address with every header right. If the game runs there and not online, the host is the cause.

## What it checks 🔍

- **Compression:** a missing, wrong or doubled `Content-Encoding`, and Brotli over plain http.
- **File types:** `.wasm` and scripts sent with a type the browser refuses.
- **Threads:** whether the build uses them, read from the `.wasm` file itself, and whether the page sends the COOP and COEP headers they need. For games in a frame, both pages count.
- **Other servers:** missing CORS and CORP headers, http files on an https page, private addresses.
- **Files:** missing or empty ones, web pages and Git LFS pointers sent in their place, half-uploaded exports.
- **The page:** a security policy that forbids WebAssembly, and frames that are refused.

It knows how Unity and Godot pages list their files. On other pages it follows the scripts and looks for `.wasm`, `.data` and `.pck` names. A file it only guessed at is never reported as the cause.

## How far you can trust the fixes ✅

| Host | How the fix was checked |
|---|---|
| nginx 1.24, Apache 2.4, Caddy 2.6 | The tests start the real server, see the check fail, paste in the printed config, and see it pass |
| Netlify, Cloudflare Pages, Vercel, Firebase, GitHub Pages, itch.io | Written from their documentation and user reports. **Not tried on the real service yet** |

Some more limits:

- The folder check predicts what a host will do. For nginx, Apache and Caddy the tests start the real server with the printed settings and check that the game's files load. For the others it goes by their documentation.
- `--play` was tested with requests from a script. Nobody has played a real game through it yet.
- The tests use small stand-in builds. Thread detection was also tried on a real Godot 4.7 `.wasm` and on a real threaded module.
- It has not been run against games on the public internet yet.
- No person has used the `--serve` page yet. Its behaviour was tested in a simulated browser, and it was opened in headless Chromium 158 on Linux for the picture above.
- It does not run your game. Bugs in the game's own code will not show up.

## What it does on the network 🌐

It makes one normal GET request for the page and for each file the page needs, 40 files at most. For large files it reads the beginning and hangs up. A folder check stays on your computer: files the page loads from other servers are counted, not fetched. It sends no cookies and reports to nobody.

A page can point at anything, so files on private addresses are never fetched unless you typed that same host yourself. The `--serve` page listens on your computer only, ignores requests from other websites, and refuses private addresses unless you pass `--allow-private`. The address test happens while connecting, so a DNS answer that changes later does not get around it. Behind an HTTP proxy the proxy looks up names, and that test cannot see them. `--serve` is made for one person on their own computer; do not put it on the internet.

## Questions 🤔

### ❓ It says "host unknown"

Name the host yourself with `--host`. Without it you still get the list of headers that the server has to send.

### ❓ It finds nothing, but the game doesn't start

It does not run your game, so a bug in the game's own code won't show up. Try `--play` on the folder: if it fails there too, the host isn't the cause.

### ❓ The fix doesn't work on my host

Please open an issue with the output of `--json`. That output contains the address you checked.

## Development 🛠️

```sh
npm test
```

There are no dependencies to install. Tests for nginx, Apache and Caddy are skipped when that server is not on your computer.

## License 📝

[MIT](LICENSE). Unity, Godot and the hosting names belong to their owners. This project is not connected to them.
