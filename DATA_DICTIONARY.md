# 公開資料集資料字典（DATA_DICTIONARY — `public_ledger.json`）

本文件說明 `public_ledger.json` 每個欄位的語意、允許值與個資／中立性邊界。去個資公開元資料以 **CC0 1.0** 釋出，歡迎媒體、研究人員與公民科技專案引用。

| 欄位名稱 | 型別 | 說明與中立性規範 |
| :--- | :--- | :--- |
| `id` | string | 唯一案件編號（格式 `YC-YYYY-NNN`），永不重複指派。 |
| `domain` | enum | `consumer`（消費行政勸導）、`traffic`（交通違停陳情）、`noise`（環境噪音公害）。 |
| `title` | string | 標的商品名稱、違停熱點路段或噪音源描述（嚴禁含自然人姓名或車牌）。 |
| `platform` | string | 銷售平台名稱或行政區路段。 |
| `productUrl` | string | 原始公開來源網址（嚴格限定 `http://` 或 `https://`）。 |
| `waybackUrl` | string | Internet Archive Wayback Machine 存檔網址（抗連結失效用）。 |
| `agency` | string | 主管機關正式全銜（如「公平交易委員會」）。 |
| `letterNo` | string | 政府正式公文字號或陳情案號。 |
| `letterDate` | string | 發函或陳情日期（ISO 8601 `YYYY-MM-DD`）。 |
| `verifyStatus` | enum | 眾包實測狀態：`persists`、`unchecked`、`modified`、`delisted`、`contested`。 |
| `officialEnforcement` | object | 正式處分分層：`status`（`advisory_only`／`penalized`／`none`），標記 `penalized` 必附 `decisionNo` 與公開 `https://` `decisionUrl`。 |
| `integrityHash` | string | 8 碼 FNV-1a 核心欄位完整性雜湊（前後端位元一致）。 |
| `revisions` | array | 不可抹除修訂審計軌跡（`at`, `actor`, `action`）。 |
| `timeline` | array | 附語意分層（`epistemic`：政府正式回覆／政府正式處分／使用者實測觀察／商家澄清）之事件時間軸。 |
