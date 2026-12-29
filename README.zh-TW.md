<div align="center">

<h1>stuckat90 🧱</h1>

<p align="center">
  <img src="https://img.shields.io/badge/%E9%81%A9%E7%94%A8-Unity%20%C2%B7%20Godot%20%C2%B7%20%E5%85%B6%E4%BB%96%E7%B6%B2%E9%A0%81%E9%81%8A%E6%88%B2-1c2620?style=for-the-badge" alt="適用: Unity · Godot · 其他網頁遊戲">
  <img src="https://img.shields.io/badge/%E8%AA%8D%E5%BE%97-9%20%E7%A8%AE%E4%B8%BB%E6%A9%9F-b5342b?style=for-the-badge" alt="認得: 9 種主機">
  <img src="https://img.shields.io/badge/%E7%9B%B8%E4%BE%9D%E5%A5%97%E4%BB%B6-%E6%B2%92%E6%9C%89-2c7a4b?style=for-the-badge" alt="相依套件: 沒有">
  <img src="https://img.shields.io/badge/node-20.10%2B-339933?style=for-the-badge" alt="node: 20.10+">
  <img src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-1c2620?style=for-the-badge" alt="授權: MIT">
</p>

<h3><a href="README.md">English</a> | 繁體中文</h3>

網頁遊戲在自己電腦上好好的，一上傳，進度條就<b>卡在 90% 左右</b>。<br>
把網址交給 stuckat90，它會說明哪裡錯了，以及<b>該改哪個主機設定</b>。

<br>

![在終端機檢查一個 Unity 遊戲：檔案用 Brotli 壓縮過，伺服器卻沒有說](docs/run-zh.png)

</div>

## 功能特色 🎯

- [x] **檢查已經上線的遊戲**，也能在上傳前檢查匯出的資料夾
- [x] **寫好你的主機要的設定**，貼上就能用，也可以直接存檔
- [x] **直接讀 `.wasm` 檔**，判斷遊戲有沒有用到多執行緒
- [x] **知道各主機自己的規定**，例如大小上限和會被略過的資料夾
- [x] **在本機用正確的標頭開起來玩**，馬上知道是不是主機的問題
- [x] **本機頁面**，給不想用終端機的人
- [x] **報告有繁體中文和英文**，也能輸出 JSON 給程式讀
- [x] **不送 cookie，也不回報**給任何人

## 畫面 📺

**上傳之前。** 指向資料夾，並說要放到哪裡：

![檢查要放上 GitHub Pages 的資料夾：壓縮和多執行緒這兩個問題會讓遊戲打不開](docs/folder-zh.png)

**不想用終端機。** `--serve` 會在你的電腦上開一個貼網址的頁面：

![本機頁面：遊戲網址、用白話說明的問題，以及要設定的標頭](docs/page-zh.png)

## 環境需求 📦

| 需要 | 用途 |
| :-- | :-- |
| Node.js 20.10 以上 | 全部功能 |
| 遊戲的網址，或匯出的資料夾 | 檢查的對象 |
| nginx、Apache 或 Caddy | 只有測試會用到，沒裝的會略過 |

## 快速開始 🚀

其他都不用裝。

```sh
npx --allow-git=root github:jackychenlu/stuckat90 https://example.com/my-game/   # 檢查遊戲
npx --allow-git=root github:jackychenlu/stuckat90 ./build --host itch             # 上傳前先檢查匯出的資料夾
npx --allow-git=root github:jackychenlu/stuckat90 --serve                        # 在本機開一個貼網址的頁面
```

npm 12 要加 `--allow-git=root` 才肯從 GitHub 下載，舊版會略過這個參數。

## 它給你的修正設定 🔧

知道是哪種主機時，它會印出可以直接貼上的設定。這是和上圖一樣的遊戲，放在 nginx 上：

```
要改的設定

放進 `server { }` 裡。如果 `root` 或 `alias` 寫在某個 `location` 裡，就放進那個 `location`。

    location ~ \.wasm\.br$ {
        types { } default_type application/wasm;
        gzip off;
        add_header Content-Encoding br;
    }
    …
```

## 選項 ⚙️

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

## 運作方式 🧭

```mermaid
flowchart TD
    A{"你給它什麼？"} -->|網址| B["讀取頁面<br>和遊戲檔案，最多 40 個"]
    A -->|資料夾| C["讀檔案<br>預測主機會怎麼做"]
    B --> D["比對伺服器的說法<br>和檔案的實際內容"]
    C --> D
    D --> E{"有沒有東西<br>擋住遊戲？"}
    E -->|有| F["用白話說明原因"]
    E -->|沒有| G["結束代碼 0"]
    F --> H["你的主機要的設定<br>貼上，或用 --write 存檔"]
```

## 上傳前先檢查 📁

它會找出少掉的檔案、只差大小寫的檔名、Git LFS 指標，以及放進子資料夾就會壞的路徑。它也知道一些主機自己的規定：itch.io、Cloudflare Pages、GitHub Pages 的大小上限，以及 GitHub Pages 會略過的資料夾。

檔案沒問題、只差主機設定時，它會印出設定；主機會從資料夾讀設定的話，`--write` 可以直接存好。

`--play` 回答另一半的問題：它在 localhost 用完全正確的標頭把資料夾開起來。那裡能玩、上線後不能玩，問題就在主機。

## 檢查什麼 🔍

- **壓縮：** `Content-Encoding` 漏掉、寫錯或壓了兩次，以及在 http 上用 Brotli。
- **檔案類型：** `.wasm` 和程式檔被標成瀏覽器不收的類型。
- **多執行緒：** 直接從 `.wasm` 檔判斷有沒有用到，再看頁面有沒有送出必要的 COOP 和 COEP 標頭。遊戲放在內嵌框裡時，內外兩頁都算。
- **別的伺服器：** 少了 CORS 或 CORP 標頭、https 頁面載入 http 檔案、內部位址。
- **檔案本身：** 不見、空的、拿到網頁或 Git LFS 指標、只上傳一半。
- **頁面：** 安全規則禁止 WebAssembly、拒絕被內嵌。

它看得懂 Unity 和 Godot 頁面怎麼列檔案。其他頁面會順著程式檔找 `.wasm`、`.data` 和 `.pck`。用猜的檔案不會被說成是遊戲打不開的原因。

## 修正設定可信到什麼程度 ✅

| 主機 | 怎麼確認的 |
|---|---|
| nginx 1.24、Apache 2.4、Caddy 2.6 | 測試會開真的伺服器，先看到檢查不過，貼上印出來的設定，再看到檢查通過 |
| Netlify、Cloudflare Pages、Vercel、Firebase、GitHub Pages、itch.io | 照說明文件和使用者回報寫的，**還沒在真的服務上試過** |

其他限制：

- 檢查資料夾時，是在預測主機會怎麼做。nginx、Apache、Caddy 的測試會用印出的設定開真的伺服器，確認遊戲檔案載得進來；其他主機照它們的說明文件判斷。
- `--play` 只用程式送請求測過，還沒有人用它玩過真的遊戲。
- 測試用的是小型替身檔案。多執行緒的判斷另外拿真的 Godot 4.7 `.wasm` 和真的多執行緒模組試過。
- 還沒拿公開網路上的遊戲跑過。
- `--serve` 的頁面還沒有真人用過，只在模擬環境測過行為，另外在 Linux 的 Chromium 158 打開過一次，拍了上面的圖。
- 它不會執行遊戲，所以抓不到遊戲程式自己的錯。

## 它會連到哪裡 🌐

頁面和遊戲需要的每個檔案各讀一次，最多 40 個檔案。大檔案只讀開頭就斷線。檢查資料夾時不會連出去：頁面從別的伺服器載入的檔案只會計數，不會去抓。不送 cookie，也不回報給任何人。

頁面可以指向任何地方，所以內部位址上的檔案一律不抓，除非那就是你自己輸入的主機。`--serve` 的頁面只有這台電腦連得到，不理會其他網站送來的請求，預設也拒絕內部位址，加上 `--allow-private` 才放行。位址是在連線當下檢查的，之後才變動的 DNS 結果繞不過去。如果你在 HTTP 代理後面，網域是由代理查的，這項檢查就看不到。`--serve` 是給一個人在自己電腦上用的，請不要放到網路上。

## 常見問題 🤔

### ❓ 它說認不出是哪種主機

用 `--host` 自己指定。沒有指定時，它還是會列出伺服器該送的標頭。

### ❓ 它說沒問題，遊戲卻還是打不開

它不會執行遊戲，所以抓不到遊戲程式自己的錯。對資料夾加上 `--play` 試試：在那裡也打不開，就不是主機的問題。

### ❓ 照著改了還是沒用

歡迎開 issue 並附上 `--json` 的結果。結果裡會有你檢查的網址。

## 開發 🛠️

```sh
npm test
```

不用安裝任何相依套件。電腦上沒有 nginx、Apache 或 Caddy 時，會略過那一組測試。

## 授權 📝

[MIT](LICENSE)。Unity、Godot 和各主機名稱屬於各自的擁有者，本專案和他們沒有關係。
