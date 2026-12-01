// moto：有機車，只記進場台數（一台一個價格，不記車牌和出場）
// 場地：各自的進出紀錄、暫離盤點、月租名單完全分開
export const LOTS = [
  { id: 'ground', name: '台體平面停車場' },
  { id: 'basement', name: '台體地下停車場', moto: true },
];
export const findLot = (id) => LOTS.find((l) => l.id === id) || null;
