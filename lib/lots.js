// moto：有機車，只記進場台數（一台一個價格，不記車牌和出場）
// holidayRate：有假日費率（每半小時的預設金額；平日 15＝每小時 30、假日 20＝每小時 40）
// payUrl：線上繳費頁（查車費用；網頁有防機器人，只能人自己貼車號查）
const PAY_URL = 'https://utaggoif.utaggo.com.tw/payment/startpay02/P4500189';
// 場地：各自的進出紀錄、暫離盤點、月租名單完全分開
export const LOTS = [
  { id: 'ground', name: '台體平面停車場', holidayRate: 20, payUrl: PAY_URL },
  { id: 'basement', name: '台體地下停車場', moto: true, payUrl: PAY_URL },
];
export const findLot = (id) => LOTS.find((l) => l.id === id) || null;
