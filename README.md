# stuckat90

Your web game works on your computer. You upload it, and the loading bar stops near 90%.

Give stuckat90 the address. It tells you what is wrong and which hosting setting to change.

[繁體中文](README.zh-TW.md)

```
$ npx --allow-git=root github:jackychenlu/stuckat90 http://localhost:8000

1 thing stops this game from loading.
Unity · nginx · 4 files checked

✗ Files are Brotli-compressed, but the server does not say so  Stops the game
  The browser gets packed bytes and cannot read them. Unity shows "Unable to parse … .br!" or stops near 90%.
  Do this: Send these files with `Content-Encoding: br`.
    /Build/game.data.br
    /Build/game.framework.js.br
    /Build/game.wasm.br

! The .wasm file is sent as `application/octet-stream`  Could be better
  The browser cannot compile it while it downloads. Most engines then start more slowly; some stop.
  Do this: Serve .wasm files as exactly `application/wasm`.
    /Build/game.wasm.br

Settings to change

Put this inside the `server { }` block. If `root` or `alias` is inside a `location` block, put it in that block instead.

    location ~ \.wasm\.br$ {
        types { } default_type application/wasm;
        gzip off;
        add_header Content-Encoding br;
    }
    …
```

## Use it

You need Node.js 20.10 or newer. There is nothing else to install.

```sh
npx --allow-git=root github:jackychenlu/stuckat90 https://example.com/my-game/   # check a game
npx --allow-git=root github:jackychenlu/stuckat90 ./build --host itch             # check an export before you upload it
npx --allow-git=root github:jackychenlu/stuckat90 --serve                        # a local page with a box for the URL
```

npm 12 downloads from GitHub only with `--allow-git=root`. Older versions ignore the flag.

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

## Check before you upload

Point it at the folder your engine exported to, and say where it is going:

```
$ npx --allow-git=root github:jackychenlu/stuckat90 ./build --host github-pages

2 things will stop this game after you upload it.
Unity · GitHub Pages · 5 files checked

✗ This host will not say these files are Brotli-compressed  Stops the game
…
✗ The game uses threads, and this host cannot send the headers they need  Stops the game
…
```

It finds missing files, names that differ only in upper and lower case, Git LFS pointers, and paths that break in a subfolder. It also knows some hosts' own rules: size limits on itch.io, Cloudflare Pages and GitHub Pages, and folders that GitHub Pages leaves out.

If the files are fine but the host needs settings, it prints them, and `--write` saves them for the hosts that read them from the folder.

`--play` answers the other half of the question. It serves the folder at a localhost address with every header right. If the game runs there and not online, the host is the cause.

## What it checks

- **Compression:** a missing, wrong or doubled `Content-Encoding`, and Brotli over plain http.
- **File types:** `.wasm` and scripts sent with a type the browser refuses.
- **Threads:** whether the build uses them, read from the `.wasm` file itself, and whether the page sends the COOP and COEP headers they need. For games in a frame, both pages count.
- **Other servers:** missing CORS and CORP headers, http files on an https page, private addresses.
- **Files:** missing or empty ones, web pages and Git LFS pointers sent in their place, half-uploaded exports.
- **The page:** a security policy that forbids WebAssembly, and frames that are refused.

It knows how Unity and Godot pages list their files. On other pages it follows the scripts and looks for `.wasm`, `.data` and `.pck` names. A file it only guessed at is never reported as the cause.

## How far you can trust the fixes

| Host | How the fix was checked |
|---|---|
| nginx 1.24, Apache 2.4, Caddy 2.6 | The tests start the real server, see the check fail, paste in the printed config, and see it pass |
| Netlify, Cloudflare Pages, Vercel, Firebase, GitHub Pages, itch.io | Written from their documentation and user reports. **Not tried on the real service yet** |

Some more limits:

- The folder check predicts what a host will do. For nginx, Apache and Caddy the tests start the real server with the printed settings and check that the game's files load. For the others it goes by their documentation.
- `--play` was tested with requests from a script. Nobody has played a real game through it yet.
- The tests use small stand-in builds. Thread detection was also tried on a real Godot 4.7 `.wasm` and on a real threaded module.
- It has not been run against games on the public internet yet.
- Nobody has looked at the `--serve` page in a real browser. Its behaviour was tested in a simulated one.
- It does not run your game. Bugs in the game's own code will not show up.

If a fix does not work on your host, please open an issue with the output of `--json`. That output contains the address you checked.

## What it does on the network

It makes one normal GET request for the page and for each file the page needs, 40 files at most. For large files it reads the beginning and hangs up. A folder check stays on your computer: files the page loads from other servers are counted, not fetched. It sends no cookies and reports to nobody.

A page can point at anything, so files on private addresses are never fetched unless you typed that same host yourself. The `--serve` page listens on your computer only, ignores requests from other websites, and refuses private addresses unless you pass `--allow-private`. The address test happens while connecting, so a DNS answer that changes later does not get around it. Behind an HTTP proxy the proxy looks up names, and that test cannot see them. `--serve` is made for one person on their own computer; do not put it on the internet.

## Tests

```sh
npm test
```

There are no dependencies to install. Tests for nginx, Apache and Caddy are skipped when that server is not on your computer.

## License

[MIT](LICENSE). Unity, Godot and the hosting names belong to their owners. This project is not connected to them.
