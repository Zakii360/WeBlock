# Filter lists

`weblock.txt` is ours and is edited by hand. Everything else is downloaded by `scripts/fetch-lists.js` (daily, by the *Update filter lists* workflow) and committed so builds don't depend on the network at compile time. The list of sources is in `scripts/lib/sources.js`.

Ads and annoyances
- EasyList, <https://easylist.to/>
- uBlock Origin: filters, annoyances (other, cookie notices), quick-fixes, unbreak, <https://github.com/uBlockOrigin/uAssets>

Trackers and malware
- EasyPrivacy, <https://easylist.to/>
- uBlock Origin privacy and badware
- AdGuard Tracking Protection and URL Tracking
- Peter Lowe's ad and tracking server list, <https://pgl.yoyo.org/adservers/>

Lists marked optional in `sources.js` are skipped if they can't be downloaded. The lists are maintained by their communities; check each project's licence before redistributing modified copies.
