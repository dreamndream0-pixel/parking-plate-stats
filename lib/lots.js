// moto：有機車，只記進場台數（一台一個價格，不記車牌和出場）
// holidayRate：有假日費率（每半小時的預設金額；平日 15＝每小時 30、假日 20＝每小時 40）
// parkboss：parkboss.tw 的車位編號和總車位（伺服器定時抓剩餘車位紀錄，合計頁換算車流量）
// payUrl：線上繳費頁（查車費用；網頁有防機器人，只能人自己貼車號查）
// altob：CAR IN 線上繳費的 siteId（scripts/monthly-sync.mjs 每 15 分鐘查新進的車，免繳費的加進月租名單）
// pay：有櫃檯繳費機（拍照記進場，出場在「繳費機」算到現在的費用、收現金後記出場）
// 場地：各自的進出紀錄、暫離盤點、月租名單完全分開
export const LOTS = [
  { id: 'liyuan', name: '立元停車場', holidayRate: 20, parkboss: { id: 'txg-1465', total: 222 }, altob: { siteId: '40671' } },
  { id: 'yuanti', name: '仁堤停車場', holidayRate: 20, parkboss: { id: 'txg-1466', total: 57 } }, // id 沿用 yuanti（原本誤寫成元堤），parkboss 上叫「大里區-公所-仁堤P」
  { id: 'lixin', name: '立新社區停車場', holidayRate: 20, parkboss: { id: 'txg-1467', total: 22 } }, // parkboss 上叫「大里區-公所-立新社區P」
  { id: 'wenhua', name: '文化中心停車場', pay: true },
];
export const findLot = (id) => LOTS.find((l) => l.id === id) || null;
