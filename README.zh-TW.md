# stuckat90

網頁遊戲在自己電腦上好好的，一上傳，進度條就卡在 90% 左右。

把網址交給 stuckat90，它會說明哪裡錯了，以及該改哪個主機設定。

[English](README.md)

```
$ npx --allow-git=root github:jackychenlu/stuckat90 http://localhost:8000 --lang zh-TW

找到 1 個會讓遊戲打不開的問題。
Unity · nginx · 檢查了 4 個檔案

✗ 檔案用 Brotli 壓縮過，伺服器卻沒有說  會讓遊戲打不開
  瀏覽器拿到壓縮過的內容，讀不懂。Unity 會顯示「Unable to parse … .br!」，或卡在 90% 左右。
  這樣改: 送出這些檔案時加上 `Content-Encoding: br`。
    /Build/game.data.br
    /Build/game.framework.js.br
    /Build/game.wasm.br

! .wasm 檔被標成 `application/octet-stream`  可以更好
  瀏覽器沒辦法邊下載邊編譯。多數引擎會變慢，有些會直接停住。
  這樣改: 讓 .wasm 檔用 `application/wasm` 送出，一字不差。
    /Build/game.wasm.br

要改的設定

放進 `server { }` 裡。如果 `root` 或 `alias` 寫在某個 `location` 裡，就放進那個 `location`。

    location ~ \.wasm\.br$ {
        types { } default_type application/wasm;
        gzip off;
        add_header Content-Encoding br;
    }
    …
```

## 怎麼用

需要 Node.js 20.10 以上，其他都不用裝。

```sh
npx --allow-git=root github:jackychenlu/stuckat90 https://example.com/my-game/   # 檢查遊戲
npx --allow-git=root github:jackychenlu/stuckat90 ./build --host itch             # 上傳前先檢查匯出的資料夾
npx --allow-git=root github:jackychenlu/stuckat90 --serve                        # 在本機開一個貼網址的頁面
```

npm 12 要加 `--allow-git=root` 才肯從 GitHub 下載，舊版會略過這個參數。

| 選項 | 用途 |
|---|---|
| `--host <名稱>` | 指定主機：`nginx`、`apache`、`caddy`、`netlify`、`cloudflare-pages`、`vercel`、`firebase`、`github-pages`、`itch` |
| `--lang en`／`--lang zh-TW` | 報告的語言 |
| `--json` | 給程式讀的原始結果 |
| `--write` | 搭配資料夾：把主機的設定檔（`.htaccess`、`_headers` 或 `vercel.json`）存在 index.html 旁邊，已經有的檔案不會動 |
| `--play` | 搭配資料夾：檢查完，在這台電腦上用正確的標頭開起來玩 |
| `--serve --port 9090` | 本機頁面的連接埠 |
| `--serve --allow-private` | 讓本機頁面也能檢查 localhost 和內部位址 |

結束代碼：0 是沒有找到會擋住遊戲的問題，1 是有，2 是用法錯誤。

## 上傳前先檢查

指向引擎匯出的資料夾，並說要放到哪裡：

```
$ npx --allow-git=root github:jackychenlu/stuckat90 ./build --host github-pages

有 2 個問題會讓遊戲上傳後打不開。
Unity · GitHub Pages · 檢查了 5 個檔案

✗ 這個主機不會說明檔案用 Brotli 壓縮過  會讓遊戲打不開
…
✗ 遊戲用了多執行緒，這個主機卻送不出必要的標頭  會讓遊戲打不開
…
```

它會找出少掉的檔案、只差大小寫的檔名、Git LFS 指標，以及放進子資料夾就會壞的路徑。它也知道一些主機自己的規定：itch.io、Cloudflare Pages、GitHub Pages 的大小上限，以及 GitHub Pages 會略過的資料夾。

檔案沒問題、只差主機設定時，它會印出設定；主機會從資料夾讀設定的話，`--write` 可以直接存好。

`--play` 回答另一半的問題：它在 localhost 用完全正確的標頭把資料夾開起來。那裡能玩、上線後不能玩，問題就在主機。

## 檢查什麼

- **壓縮：** `Content-Encoding` 漏掉、寫錯或壓了兩次，以及在 http 上用 Brotli。
- **檔案類型：** `.wasm` 和程式檔被標成瀏覽器不收的類型。
- **多執行緒：** 直接從 `.wasm` 檔判斷有沒有用到，再看頁面有沒有送出必要的 COOP 和 COEP 標頭。遊戲放在內嵌框裡時，內外兩頁都算。
- **別的伺服器：** 少了 CORS 或 CORP 標頭、https 頁面載入 http 檔案、內部位址。
- **檔案本身：** 不見、空的、拿到網頁或 Git LFS 指標、只上傳一半。
- **頁面：** 安全規則禁止 WebAssembly、拒絕被內嵌。

它看得懂 Unity 和 Godot 頁面怎麼列檔案。其他頁面會順著程式檔找 `.wasm`、`.data` 和 `.pck`。用猜的檔案不會被說成是遊戲打不開的原因。

## 修正設定可信到什麼程度

| 主機 | 怎麼確認的 |
|---|---|
| nginx 1.24、Apache 2.4、Caddy 2.6 | 測試會開真的伺服器，先看到檢查不過，貼上印出來的設定，再看到檢查通過 |
| Netlify、Cloudflare Pages、Vercel、Firebase、GitHub Pages、itch.io | 照說明文件和使用者回報寫的，**還沒在真的服務上試過** |

其他限制：

- 檢查資料夾時，是在預測主機會怎麼做。nginx、Apache、Caddy 的測試會用印出的設定開真的伺服器，確認遊戲檔案載得進來；其他主機照它們的說明文件判斷。
- `--play` 只用程式送請求測過，還沒有人用它玩過真的遊戲。
- 測試用的是小型替身檔案。多執行緒的判斷另外拿真的 Godot 4.7 `.wasm` 和真的多執行緒模組試過。
- 還沒拿公開網路上的遊戲跑過。
- `--serve` 的頁面還沒有人在真的瀏覽器裡看過，只在模擬環境測過行為。
- 它不會執行遊戲，所以抓不到遊戲程式自己的錯。

修正設定在你的主機上沒有用的話，歡迎開 issue 並附上 `--json` 的結果。結果裡會有你檢查的網址。

## 它會連到哪裡

頁面和遊戲需要的每個檔案各讀一次，最多 40 個檔案。大檔案只讀開頭就斷線。檢查資料夾時不會連出去：頁面從別的伺服器載入的檔案只會計數，不會去抓。不送 cookie，也不回報給任何人。

頁面可以指向任何地方，所以內部位址上的檔案一律不抓，除非那就是你自己輸入的主機。`--serve` 的頁面只有這台電腦連得到，不理會其他網站送來的請求，預設也拒絕內部位址，加上 `--allow-private` 才放行。位址是在連線當下檢查的，之後才變動的 DNS 結果繞不過去。如果你在 HTTP 代理後面，網域是由代理查的，這項檢查就看不到。`--serve` 是給一個人在自己電腦上用的，請不要放到網路上。

## 測試

```sh
npm test
```

不用安裝任何相依套件。電腦上沒有 nginx、Apache 或 Caddy 時，會略過那一組測試。

## 授權

[MIT](LICENSE)。Unity、Godot 和各主機名稱屬於各自的擁有者，本專案和他們沒有關係。
