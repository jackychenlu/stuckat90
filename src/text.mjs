// Every sentence the tool says, in both languages.
const code = (s) => `\`${s}\``;
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
const ENC = { br: 'Brotli', gzip: 'gzip' };

export const LANGS = ['en', 'zh-TW'];

/** id -> { en, zh } -> data -> [title, why, what to do] */
const FINDINGS = {
  'page-unreachable': {
    en: (d) => ['The page did not answer', `The connection failed (${d.reason}).`, 'Check the address, and that the site is up.'],
    zh: (d) => ['頁面沒有回應', `連線失敗（${d.reason}）。`, '確認網址有沒有打錯，以及網站有沒有開著。'],
  },
  'page-private': {
    en: () => ['That address is not on the public internet', 'It points to this computer or a private network.', 'Use the command line to check a local server: `stuckat90 http://localhost:8000`.'],
    zh: () => ['這個網址不在公開網路上', '它指向這台電腦或內部網路。', '要檢查本機伺服器，請改用命令列：`stuckat90 http://localhost:8000`。'],
  },
  'page-status': {
    en: (d) => [`The page answers with HTTP ${d.status}`, 'Players get an error page and never reach the game.', 'Check that index.html was uploaded and that the address is right.'],
    zh: (d) => [`頁面回傳 HTTP ${d.status}`, '玩家只會看到錯誤頁，到不了遊戲。', '確認 index.html 有上傳，網址也正確。'],
  },
  'page-type': {
    en: (d) => [`The page is sent as ${code(d.type)}, not as HTML`, 'The browser downloads it or shows its source code.', 'Serve .html files as `text/html`.'],
    zh: (d) => [`頁面被標成 ${code(d.type)}，不是 HTML`, '瀏覽器會把它下載下來，或直接顯示原始碼。', '讓 .html 檔用 `text/html` 送出。'],
  },
  'page-encoding': {
    en: (d) => ['The browser cannot unpack the page', `The server says it is compressed with ${d.declared}, but it is not.`, 'Remove the rule that adds Content-Encoding to .html files.'],
    zh: (d) => ['瀏覽器解不開這個頁面', `伺服器說它用 ${d.declared} 壓縮過，實際上沒有。`, '拿掉替 .html 加上 Content-Encoding 的規則。'],
  },
  'nothing-found': {
    en: () => ['No game files found on this page', 'The page loads no script this tool can follow.', 'Paste the address of the game itself, not of a page about it.'],
    zh: () => ['這一頁找不到遊戲檔案', '頁面上沒有這個工具能追下去的程式。', '請貼遊戲本身的網址，不是介紹頁。'],
  },
  'frame-refused': {
    en: (d) => ['The game refuses to be shown inside another page', `It sends ${code(`X-Frame-Options: ${d.value}`)}, so the frame stays blank.`, 'Remove that header from the game page.'],
    zh: (d) => ['遊戲拒絕被放進別的頁面', `它送出 ${code(`X-Frame-Options: ${d.value}`)}，所以框裡是空白的。`, '拿掉遊戲頁面的這個標頭。'],
  },
  'mixed-content': {
    en: () => ['The page is https but loads files over http', 'Browsers block these requests, so the files never arrive.', 'Use https or a relative address for these files.'],
    zh: () => ['頁面是 https，卻用 http 載入檔案', '瀏覽器會擋下這些請求，檔案永遠不會到。', '這些檔案改用 https 或相對路徑。'],
  },
  'private-address': {
    en: () => ['The page asks for a file at a private address', 'It works on your computer, but nobody else can reach it. This tool did not open it either.', 'Upload the file and point to it with a relative path.'],
    zh: () => ['頁面要從內部位址載入檔案', '在你的電腦上可以，但別人都連不到。這個工具也沒有打開它。', '把檔案上傳，改用相對路徑。'],
  },
  'file-unreachable': {
    en: (d) => ['A file did not answer', `The connection failed (${d.reason}).`, 'Try again. If it keeps failing, check the server that holds this file.'],
    zh: (d) => ['有檔案沒有回應', `連線失敗（${d.reason}）。`, '再試一次。一直失敗的話，檢查放這個檔案的伺服器。'],
  },
  missing: {
    en: (d) => d.actual ? ['A file name differs in upper and lower case', `The page asks for one name, but the file is called ${code(d.actual)}. It works on Windows and macOS, not on a web host.`, 'Make the two names the same.'] : [`A file is missing (HTTP ${d.status})`, d.rootPath
      ? 'The page asks for it at the top of the site, but the game lives in a subfolder.'
      : d.underscore ? 'GitHub Pages leaves out folders that start with an underscore.' : 'The page asks for it, but it is not there. Upper and lower case count.',
    d.rootPath ? 'Make the path relative. In Vite, set `base: "./"` and build again.'
      : d.underscore ? 'Add an empty file named `.nojekyll` next to index.html.' : 'Upload the file, or fix its name.'],
    zh: (d) => d.actual ? ['檔名的大小寫不一致', `頁面要的名字和實際檔名 ${code(d.actual)} 不同。在 Windows 和 macOS 上可以，放上網頁主機就找不到。`, '把兩邊的名字改成一樣。'] : [`少了檔案（HTTP ${d.status}）`, d.rootPath
      ? '頁面到網站最上層找它，但遊戲放在子資料夾裡。'
      : d.underscore ? 'GitHub Pages 會略過底線開頭的資料夾。' : '頁面要它，但那裡沒有。大小寫不同也算不同檔案。',
    d.rootPath ? '改成相對路徑。用 Vite 的話，設定 `base: "./"` 再重新打包。'
      : d.underscore ? '在 index.html 旁邊放一個名為 `.nojekyll` 的空檔案。' : '把檔案上傳，或改對檔名。'],
  },
  'http-error': {
    en: (d) => [`A file answers with HTTP ${d.status}`, 'The server knows the address but will not hand the file over.', 'Check file permissions, and any rule that blocks this file type.'],
    zh: (d) => [`有檔案回傳 HTTP ${d.status}`, '伺服器認得這個位址，但不肯給檔案。', '檢查檔案權限，以及有沒有擋掉這種檔案的規則。'],
  },
  'html-instead': {
    en: () => ['A web page comes back instead of the game file', 'The console shows "Unexpected token \'<\'" or "expected magic word 00 61 73 6d". The file is usually missing, and a catch-all rule sends index.html in its place.', 'Upload the file, and keep the catch-all rule away from files that do not exist.'],
    zh: () => ['要遊戲檔案，拿到的卻是網頁', '主控台會出現「Unexpected token \'<\'」或「expected magic word 00 61 73 6d」。通常是檔案不在，而「找不到就給 index.html」的規則頂替了它。', '把檔案上傳，並讓那條規則不要套用到不存在的檔案。'],
  },
  'lfs-pointer': {
    en: () => ['A Git LFS pointer was uploaded instead of the file', 'It is about 130 bytes of text that says where the real file is. GitHub Pages does not fetch the real one.', 'Take the file out of Git LFS, or deploy with a workflow that checks out LFS files.'],
    zh: () => ['上傳的是 Git LFS 的指標，不是檔案', '那只是大約 130 bytes 的文字，寫著真正的檔案在哪。GitHub Pages 不會去抓真的檔案。', '把這個檔案移出 Git LFS，或改用會取出 LFS 檔案的部署流程。'],
  },
  'no-index': {
    en: (d) => ['There is no index.html in this folder', d.found ? `There is one at ${code(d.found)}.` : 'Web hosts open that file first.', d.found ? 'Check and upload the folder that holds it, not the one above.' : 'Point at the folder your engine exported to.'],
    zh: (d) => ['這個資料夾裡沒有 index.html', d.found ? `${code(d.found)} 有一個。` : '網頁主機會先打開這個檔案。', d.found ? '檢查和上傳時，選它所在的資料夾，不要選外面那層。' : '請指向引擎匯出的那個資料夾。'],
  },
  'host-encoding': {
    en: (d) => [`Your host has to say these files are ${ENC[d.encoding]}-compressed`, `Without that, the browser cannot read them and loading stops.${d.encoding === 'br' ? ' Brotli also needs https.' : ''}`, `Send these files with ${code(`Content-Encoding: ${d.encoding}`)}.`],
    zh: (d) => [`主機要說明這些檔案用 ${ENC[d.encoding]} 壓縮過`, `沒說的話，瀏覽器讀不懂，載入會停住。${d.encoding === 'br' ? 'Brotli 還需要 https。' : ''}`, `送出這些檔案時加上 ${code(`Content-Encoding: ${d.encoding}`)}。`],
  },
  'host-no-encoding': {
    en: (d) => [`This host will not say these files are ${ENC[d.encoding]}-compressed`, 'The browser gets packed bytes, cannot read them, and loading stops.', 'Change the build before you upload. The step is below.'],
    zh: (d) => [`這個主機不會說明檔案用 ${ENC[d.encoding]} 壓縮過`, '瀏覽器拿到壓縮過的內容，讀不懂，載入會停住。', '上傳前先改打包設定，步驟在下面。'],
  },
  'host-isolation': {
    en: () => ['The game uses threads, so the page needs two extra headers', 'Without them the browser has no SharedArrayBuffer and the game stops at the start. Threads also need https.', 'Turn them on at your host. The setting is below.'],
    zh: () => ['遊戲用了多執行緒，頁面要多兩個標頭', '少了它們，瀏覽器沒有 SharedArrayBuffer，遊戲一開始就會停住。多執行緒也需要 https。', '在主機上開啟，設定在下面。'],
  },
  'host-no-isolation': {
    en: () => ['The game uses threads, and this host cannot send the headers they need', 'The browser will have no SharedArrayBuffer and the game stops at the start.', 'Change the build or the host. The step is below.'],
    zh: () => ['遊戲用了多執行緒，這個主機卻送不出必要的標頭', '瀏覽器不會有 SharedArrayBuffer，遊戲一開始就會停住。', '改打包設定或換主機，步驟在下面。'],
  },
  'host-wasm-type': {
    en: () => ['Your server may not know the .wasm file type', 'Common nginx and Apache versions do not. The browser then cannot compile the file while it downloads. Most engines start more slowly; some stop.', 'Serve .wasm files as exactly `application/wasm`.'],
    zh: () => ['你的伺服器可能不認得 .wasm', '常見版本的 nginx 和 Apache 都不認得。這樣瀏覽器沒辦法邊下載邊編譯，多數引擎會變慢，有些會直接停住。', '讓 .wasm 檔用 `application/wasm` 送出，一字不差。'],
  },
  'host-limit': {
    en: (d) => [{
      file: `A file is too large for this host (${mb(d.value)})`, total: `The export is too large for this host (${mb(d.value)})`,
      count: `Too many files for this host (${d.value})`, path: `A file name is too long for this host (${d.value} characters)`,
    }[d.what], `The limit is ${d.what === 'count' ? `${d.max} files` : d.what === 'path' ? `${d.max} characters, folders included` : mb(d.max)}.`, {
      file: 'Compress it more, split it, or load it from another server.', total: 'Leave out files the game does not need, or compress sound and pictures more.',
      count: 'Pack the small files together, and leave out files the game does not need.', path: 'Shorten the file or folder names.',
    }[d.what]],
    zh: (d) => [{
      file: `有檔案超過這個主機的大小上限（${mb(d.value)}）`, total: `整份匯出超過這個主機的大小上限（${mb(d.value)}）`,
      count: `檔案數超過這個主機的上限（${d.value} 個）`, path: `有檔名超過這個主機的長度上限（${d.value} 個字元）`,
    }[d.what], `上限是 ${d.what === 'count' ? `${d.max} 個檔案` : d.what === 'path' ? `${d.max} 個字元，資料夾名稱也算` : mb(d.max)}。`, {
      file: '壓得更小、拆開，或改從別的伺服器載入。', total: '拿掉遊戲用不到的檔案，或把聲音和圖片壓得更小。',
      count: '把小檔案打包在一起，並拿掉遊戲用不到的檔案。', path: '縮短檔名或資料夾名稱。',
    }[d.what]],
  },
  'absolute-path': {
    en: (d) => ['The page looks for files at the top of the site', d.host === 'itch' ? 'itch.io puts every game in a subfolder, so these files will not be found.' : 'That works only if the game is not in a subfolder of the site.', 'Make the paths relative. In Vite, set `base: "./"` and build again.'],
    zh: (d) => ['頁面到網站最上層找檔案', d.host === 'itch' ? 'itch.io 會把每個遊戲放進子資料夾，所以會找不到這些檔案。' : '只有遊戲不在子資料夾裡時才找得到。', '改成相對路徑。用 Vite 的話，設定 `base: "./"` 再重新打包。'],
  },
  'external-files': {
    en: (d) => [`${d.count} ${d.count === 1 ? 'file comes' : 'files come'} from other servers`, 'These were not checked.', 'After you upload, check the address of the game too.'],
    zh: (d) => [`有 ${d.count} 個檔案來自別的伺服器`, '這些沒有檢查。', '上傳後，再檢查一次遊戲的網址。'],
  },
  empty: {
    en: () => ['A file is empty', 'The server sends 0 bytes. The upload was probably cut off.', 'Upload the file again.'],
    zh: () => ['有檔案是空的', '伺服器送出 0 bytes，可能是上傳到一半斷了。', '重新上傳。'],
  },
  'encoding-missing': {
    en: (d) => [`Files are ${ENC[d.encoding]}-compressed, but the server does not say so`, `The browser gets packed bytes and cannot read them. Unity shows "Unable to parse … .${d.encoding === 'br' ? 'br' : 'gz'}!" or stops near 90%.`, `Send these files with ${code(`Content-Encoding: ${d.encoding}`)}.`],
    zh: (d) => [`檔案用 ${ENC[d.encoding]} 壓縮過，伺服器卻沒有說`, `瀏覽器拿到壓縮過的內容，讀不懂。Unity 會顯示「Unable to parse … .${d.encoding === 'br' ? 'br' : 'gz'}!」，或卡在 90% 左右。`, `送出這些檔案時加上 ${code(`Content-Encoding: ${d.encoding}`)}。`],
  },
  'encoding-wrong': {
    en: (d) => [`The server says ${code(d.declared)}, but the file is ${d.actual ? `${ENC[d.actual]}-compressed` : 'not compressed that way'}`, 'The browser stops with ERR_CONTENT_DECODING_FAILED.', 'Change or remove the rule that adds Content-Encoding to these files.'],
    zh: (d) => [`伺服器說是 ${code(d.declared)}，檔案其實${d.actual ? `是 ${ENC[d.actual]} 壓縮` : '不是這樣壓的'}`, '瀏覽器會停在 ERR_CONTENT_DECODING_FAILED。', '改掉或移除替這些檔案加 Content-Encoding 的規則。'],
  },
  'encoding-double': {
    en: (d) => ['Files are compressed twice', `The browser undoes ${code(d.declared)} once and finds ${ENC[d.encoding]} data inside. The server compressed files that were already packed.`, 'Turn off on-the-fly compression for these files, and send the header that matches the build.'],
    zh: (d) => ['檔案被壓了兩次', `瀏覽器解開一次 ${code(d.declared)}，裡面還是 ${ENC[d.encoding]} 資料。伺服器把已經壓好的檔案又壓了一次。`, '對這些檔案關掉即時壓縮，並送出和打包設定相符的標頭。'],
  },
  'brotli-over-http': {
    en: () => ['Brotli files need https', 'Browsers do not accept Brotli over plain http, so these files cannot be read.', 'Turn on https, or build with gzip instead.'],
    zh: () => ['Brotli 檔案需要 https', '瀏覽器在 http 連線上不接受 Brotli，所以讀不了這些檔案。', '開啟 https，或改用 gzip 打包。'],
  },
  'unityweb-slow': {
    en: (d) => ['The game unpacks its own files, which is slower', `This is Unity's Decompression Fallback. It works without any server settings.`, `Optional: send .unityweb files with ${code(`Content-Encoding: ${d.encoding}`)} and the browser does it faster.`],
    zh: (d) => ['遊戲自己解壓縮，會慢一點', '這是 Unity 的 Decompression Fallback，不必設定伺服器也能用。', `可做可不做：送出 .unityweb 時加上 ${code(`Content-Encoding: ${d.encoding}`)}，瀏覽器會解得更快。`],
  },
  'wasm-type': {
    en: (d) => [`The .wasm file is sent as ${d.type ? code(d.type) : 'an unknown type'}`, 'The browser cannot compile it while it downloads. Most engines then start more slowly; some stop.', 'Serve .wasm files as exactly `application/wasm`.'],
    zh: (d) => [`.wasm 檔${d.type ? `被標成 ${code(d.type)}` : '沒有標類型'}`, '瀏覽器沒辦法邊下載邊編譯。多數引擎會變慢，有些會直接停住。', '讓 .wasm 檔用 `application/wasm` 送出，一字不差。'],
  },
  'script-type': {
    en: (d) => [`A script is sent as ${d.type ? code(d.type) : 'an unknown type'}, so the browser will not run it`, d.module ? 'Module scripts must have a JavaScript type.' : d.nosniff ? 'The `nosniff` header tells the browser to trust that type.' : 'Browsers never run a script with this type.', 'Serve .js files as `text/javascript`.'],
    zh: (d) => [`程式檔${d.type ? `被標成 ${code(d.type)}` : '沒有標類型'}，瀏覽器不會執行`, d.module ? 'module 程式一定要是 JavaScript 類型。' : d.nosniff ? '`nosniff` 標頭要求瀏覽器照這個類型處理。' : '瀏覽器從不執行標成這種類型的程式。', '讓 .js 檔用 `text/javascript` 送出。'],
  },
  'not-compressed': {
    en: (d) => ['Large files are sent without compression', `At least one is ${mb(d.size)}. Players wait longer than they need to.`, 'Turn on gzip or Brotli for .js and .wasm.'],
    zh: (d) => ['大檔案沒有壓縮就送出', `其中一個有 ${mb(d.size)}，玩家會多等一段時間。`, '替 .js 和 .wasm 開啟 gzip 或 Brotli。'],
  },
  'size-mismatch': {
    en: (d) => ['A file has a different size than the page expects', `It should be ${d.expected} bytes and is ${d.size}. The page and the file may come from two different exports.`, 'Upload the whole export again.'],
    zh: (d) => ['檔案大小和頁面記的不一樣', `應該是 ${d.expected} bytes，實際是 ${d.size}。頁面和檔案可能來自兩次不同的匯出。`, '把整份匯出重新上傳。'],
  },
  'cors-missing': {
    en: (d) => ['Another server holds the files and does not share them', d.allow ? `It only allows ${code(d.allow)}.` : 'The browser blocks the download ("blocked by CORS policy").', `On the server that holds the files, send ${code(`Access-Control-Allow-Origin: ${d.origin}`)}.`],
    zh: (d) => ['檔案放在別的伺服器，而它不開放給你用', d.allow ? `它只允許 ${code(d.allow)}。` : '瀏覽器會擋下載（「blocked by CORS policy」）。', `在放檔案的那台伺服器送出 ${code(`Access-Control-Allow-Origin: ${d.origin}`)}。`],
  },
  'corp-missing': {
    en: () => ['A script from another site is blocked', 'Your page sends `Cross-Origin-Embedder-Policy: require-corp`, which shuts out files that do not opt in.', 'Host the script yourself, or add `crossorigin` to its tag if that site allows it.'],
    zh: () => ['來自別的網站的程式被擋下', '你的頁面送出 `Cross-Origin-Embedder-Policy: require-corp`，沒有表明同意的檔案都進不來。', '把程式放到自己的網站，或在標籤加上 `crossorigin`（對方要允許）。'],
  },
  'csp-wasm': {
    en: () => ["The page's own security policy forbids WebAssembly", 'Content-Security-Policy limits scripts and does not allow compiling .wasm.', "Add `'wasm-unsafe-eval'` to its script-src."],
    zh: () => ['頁面自己的安全規則不准用 WebAssembly', 'Content-Security-Policy 限制了程式來源，沒有允許編譯 .wasm。', "在 script-src 加上 `'wasm-unsafe-eval'`。"],
  },
  'godot-insecure': {
    en: () => ['Godot 4 needs https', 'Over plain http the game stops with "Secure Context" in its error message.', 'Turn on https. Only localhost works without it.'],
    zh: () => ['Godot 4 需要 https', '用 http 開會停下來，錯誤訊息裡有「Secure Context」。', '開啟 https。只有 localhost 可以不用。'],
  },
  'threads-insecure': {
    en: () => ['The game uses threads, and threads need https', 'Over plain http browsers never offer SharedArrayBuffer, whatever headers you send.', 'Turn on https.'],
    zh: () => ['遊戲用了多執行緒，這需要 https', '用 http 連線時，不管送什麼標頭，瀏覽器都不提供 SharedArrayBuffer。', '開啟 https。'],
  },
  'isolation-missing': {
    en: (d) => ['The game uses threads, and the page is missing headers they need', `${d.embedded ? 'The page around the game counts too. ' : ''}Without them the browser has no SharedArrayBuffer and the game stops at the start.`, `Add: ${d.missing.map(code).join(', ')}`],
    zh: (d) => ['遊戲用了多執行緒，頁面卻少了必要的標頭', `${d.embedded ? '包住遊戲的外層頁面也算在內。' : ''}少了它們，瀏覽器沒有 SharedArrayBuffer，遊戲一開始就會停住。`, `加上：${d.missing.map(code).join('、')}`],
  },
  'isolation-worker': {
    en: () => ['Threads depend on a service worker workaround', 'The page reloads once on the first visit, and it can fail inside another page or in private windows.', 'If your host lets you set headers, set the two Cross-Origin headers there instead.'],
    zh: () => ['多執行緒靠 service worker 的變通做法', '第一次開會重新整理一次；放在別的頁面裡或無痕視窗時可能失敗。', '主機能設定標頭的話，直接在那裡加上兩個 Cross-Origin 標頭。'],
  },
  'frame-not-isolated': {
    en: () => ['The frame around the game does not pass isolation on', 'The headers are right, but the frame needs permission before threads work.', 'Add `allow="cross-origin-isolated"` to the iframe tag.'],
    zh: () => ['包住遊戲的框沒有把隔離權限傳進去', '標頭都對，但框要先給權限，多執行緒才能用。', '在 iframe 標籤加上 `allow="cross-origin-isolated"`。'],
  },
};

const WHERE = {
  nginx: ['Put this inside the `server { }` block. If `root` or `alias` is inside a `location` block, put it in that block instead.', '放進 `server { }` 裡。如果 `root` 或 `alias` 寫在某個 `location` 裡，就放進那個 `location`。'],
  apache: ['Save this as `.htaccess` next to index.html. It needs mod_headers and `AllowOverride FileInfo`.', '存成 index.html 旁邊的 `.htaccess`。需要 mod_headers 和 `AllowOverride FileInfo`。'],
  caddy: ['Put this inside your site block.', '放進你的網站區塊裡。'],
  'headers-file': ['Save this as `_headers` in the folder you publish.', '存成 `_headers`，放在你發佈的資料夾裡。'],
  vercel: ['Merge this into `vercel.json`.', '併進 `vercel.json`。'],
  firebase: ['Merge this into `firebase.json`.', '併進 `firebase.json`。'],
  'unknown-folder': ['These are the headers your host has to send. Add --host with its name to get a config file.', '以下是主機該送出的標頭。加上 --host 和主機名稱，就能拿到設定檔。'],
  unknown: ['I could not tell which host this is. These are the headers it has to send. Name the host (the Host menu, or --host) to get a config file.', '看不出這是哪一種主機。以下是它該送出的標頭；指定主機（主機選單或 --host）就能拿到設定檔。'],
};

const STEPS = {
  'unity-fallback': [(h) => `${h} is not a place to set Content-Encoding, so change the build. In Unity: Project Settings > Player > Web > Publishing Settings, tick Decompression Fallback, build and upload again. Or set Compression Format to Disabled.`,
    (h) => `${h} 不適合設定 Content-Encoding，所以改打包設定。在 Unity 開 Project Settings > Player > Web > Publishing Settings，勾選 Decompression Fallback，重新打包再上傳。也可以把 Compression Format 改成 Disabled。`],
  'upload-uncompressed': [(h) => `${h} is not a place to set Content-Encoding. Upload the files uncompressed, without .br or .gz, and point the page at those names.`,
    (h) => `${h} 不適合設定 Content-Encoding。請上傳沒壓縮的檔案（不帶 .br 或 .gz），頁面也改用那些檔名。`],
  'itch-isolation': [() => 'On itch.io: Edit game > Embed options > Frame options, tick SharedArrayBuffer support, and save.',
    () => '在 itch.io 開 Edit game > Embed options > Frame options，勾選 SharedArrayBuffer support 再儲存。'],
  'no-threads-godot': [(h) => `${h} cannot send custom headers. In Godot's Web export preset, turn off Thread Support and export again. If you need threads, turn on Progressive Web App and Ensure Cross Origin Isolation Headers.`,
    (h) => `${h} 不能自訂標頭。在 Godot 的 Web 匯出設定關掉 Thread Support 再匯出。一定要用多執行緒的話，開啟 Progressive Web App 和 Ensure Cross Origin Isolation Headers。`],
  'no-threads-unity': [(h) => `${h} cannot send custom headers. In Unity's Web Publishing Settings, turn off Enable Native C/C++ Multithreading and build again, or move to a host that lets you set headers.`,
    (h) => `${h} 不能自訂標頭。在 Unity 的 Web Publishing Settings 關掉 Enable Native C/C++ Multithreading 再打包，或換到能設定標頭的主機。`],
  'no-threads-other': [(h) => `${h} cannot send custom headers. Build without threads, or move to a host that lets you set headers.`,
    (h) => `${h} 不能自訂標頭。改成不用多執行緒的版本，或換到能設定標頭的主機。`],
  'vercel-recheck': [() => 'Run this check again after you deploy. In 2025 people reported that Vercel compressed ready-made .br files a second time.',
    () => '部署後請再檢查一次。2025 年有人回報 Vercel 會把壓好的 .br 檔再壓一次。'],
};

const UI = {
  blocker: ['Stops the game', '會讓遊戲打不開'],
  setup: ['Your host has to do this', '主機要配合'],
  warning: ['Could be better', '可以更好'],
  note: ['Note', '備註'],
  todo: ['Do this', '這樣改'],
  files: ['Files', '檔案'],
  more: [(n) => `and ${n} more`, (n) => `還有 ${n} 個`],
  fix: ['Settings to change', '要改的設定'],
  after: ['Then', '接著執行'],
  ok: ['Nothing here stops the game from loading.', '沒有找到會讓遊戲打不開的設定。'],
  okHint: ['If it still fails, open the browser console: the cause is in the game itself, not in the hosting.', '如果還是打不開，請看瀏覽器主控台：問題可能在遊戲本身，不在主機設定。'],
  bad: [(n) => `${n} ${n === 1 ? 'thing stops' : 'things stop'} this game from loading.`, (n) => `找到 ${n} 個會讓遊戲打不開的問題。`],
  summary: [(e, h, n) => `${e} · ${h} · ${n} files checked`, (e, h, n) => `${e} · ${h} · 檢查了 ${n} 個檔案`],
  unknownEngine: ['engine unknown', '認不出引擎'],
  noHost: ['no host chosen', '沒有指定主機'],
  unknownHost: ['host unknown', '認不出主機'],
  frame: [(u) => `The game runs in a frame. Checked: ${u}`, (u) => `遊戲放在內嵌框裡，檢查的是：${u}`],
  'tested-server': [(h) => `Tried on a real ${h} server.`, (h) => `在真的 ${h} 伺服器上試過。`],
  'tested-docs': [(h) => `Written from ${h}'s documentation. Not tried there yet.`, (h) => `照 ${h} 的說明文件寫的，還沒在上面實際試過。`],
  folderOk: ['This export is ready to upload.', '這份匯出可以上傳了。'],
  folderSetup: ['The files are fine. Your host needs the settings below.', '檔案沒問題，主機需要下面的設定。'],
  folderBad: [(n) => `${n} ${n === 1 ? 'thing' : 'things'} will stop this game after you upload it.`, (n) => `有 ${n} 個問題會讓遊戲上傳後打不開。`],
  noFolder: ['There is no such folder.', '找不到這個資料夾。'],
  written: [(f) => `Saved ${f} next to index.html.`, (f) => `已把 ${f} 存在 index.html 旁邊。`],
  same: [(f) => `${f} already has these settings.`, (f) => `${f} 已經有這些設定。`],
  exists: [(f) => `${f} already exists, so I left it alone. Add the lines above yourself.`, (f) => `${f} 已經存在，所以沒有動它。請自己加上面那幾行。`],
  nothingToWrite: ['There is no settings file to save for this check.', '這次沒有設定檔可以存。'],
  play: [(u) => `Play it here: ${u}\nThis server sends the right headers. If the game runs here but not online, the host is the cause.\nPress Ctrl+C to stop.`, (u) => `在這裡玩：${u}\n這個伺服器會送出正確的標頭。這裡能玩、上線後不能玩，問題就在主機。\n按 Ctrl+C 結束。`],
  badUrl: ['That is not a web address.', '這不是網址。'],
};

const pick = (lang) => (lang === 'zh-TW' ? 1 : 0);
export const ui = (lang, key, ...args) => {
  const value = UI[key][pick(lang)];
  return typeof value === 'function' ? value(...args) : value;
};
export const findingText = (lang, finding) => {
  const [title, why, action] = FINDINGS[finding.id][lang === 'zh-TW' ? 'zh' : 'en'](finding.data);
  return { title, why, action };
};
export const whereText = (lang, where) => WHERE[where][pick(lang)];
export const stepText = (lang, step, hostName) => STEPS[step][pick(lang)](hostName);
export const findingIds = Object.keys(FINDINGS);
