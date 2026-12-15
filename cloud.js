// Облако: база данных на Google Диске через Apps Script (код сервера лежит в server/Code.gs).
// Аккаунты детей хранятся по почте, родитель находит детей по «почте родителя».

const CLOUD_URL = 'https://script.google.com/macros/s/AKfycbw5nFgiJNFrAxmXmdYH2mgsjrUHc_UwRSO1-T5JJCeSO0qVzNoDYdq4XvrUulerWd_-/exec';
const CLOUD_TOKEN = 'QWERTYUIOPASDFGHJKLZXCVBNM';
const SESSION_KEY = 'grosh-session';

let session = null; // { email, token } — кто сейчас вошёл как ребёнок
let cloudReady = false; // пока не загрузили данные из облака, ничего не отправляем
let pendingSave = null; // { timer, saved, session }

// Один запрос к серверу. Всегда возвращает объект: либо ответ, либо { error }.
async function cloudCall(action, payload = {}) {
  const result = await cloudCallOnce(action, payload);
  // Один повтор: Apps Script иногда рвёт первое соединение («холодный старт»).
  if (result.error === 'network') {
    await new Promise((resolve) => setTimeout(resolve, 800));
    const retry = await cloudCallOnce(action, payload);
    if (retry.error !== 'network') return retry;
    // Браузер блокирует fetch (CORS): пробуем через <script>, это работает везде.
    if (['login', 'parentLogin', 'load'].includes(action)) {
      const viaScript = await cloudCallJsonp(action, payload);
      if (viaScript) return viaScript;
    }
    return retry;
  }
  return result;
}

function cloudCallJsonp(action, payload) {
  return new Promise((resolve) => {
    const name = 'groshCb' + Date.now() + Math.floor(Math.random() * 1000);
    const data = JSON.stringify({ token: CLOUD_TOKEN, action, ...payload });
    const script = document.createElement('script');
    const done = (value) => {
      clearTimeout(timer);
      delete window[name];
      script.remove();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), 25000);
    window[name] = (value) => done(value);
    script.onerror = () => done(null);
    script.src = CLOUD_URL + '?callback=' + name + '&d=' + encodeURIComponent(data);
    document.head.appendChild(script);
  });
}

async function cloudCallOnce(action, payload) {
  try {
    const response = await fetch(CLOUD_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' }, // без preflight-запроса
      body: JSON.stringify({ token: CLOUD_TOKEN, action, ...payload }),
    });
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      // Сервер ответил не JSON (страница ошибки Google, запрос доступа и т.п.).
      console.warn('Сервер ответил не JSON:', response.status, text.slice(0, 200));
      return { error: 'bad_response', detail: 'HTTP ' + response.status + ': ' + text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) };
    }
  } catch (error) {
    console.warn('Облако недоступно:', error);
    return { error: 'network', detail: String((error && error.message) || error) };
  }
}

function saveSession() {
  writeStorage(SESSION_KEY, JSON.stringify(session));
}

function restoreSession() {
  try {
    session = JSON.parse(readStorage(SESSION_KEY));
  } catch {
    session = null;
  }
}

function sendSave(saved, owner) {
  cloudCall('save', { email: owner.email, session: owner.token, state: saved }).then((result) => {
    // Лимит и одобрение задаёт родитель: подтягиваем их из базы.
    if (result.ok && result.parent && session && session.email === owner.email) {
      state.parent = result.parent;
    }
  });
}

function cloudSave(saved) {
  if (!session || !cloudReady) return;
  if (pendingSave) clearTimeout(pendingSave.timer);
  const owner = session; // запоминаем, чей это прогресс
  pendingSave = {
    saved,
    owner,
    timer: setTimeout(() => {
      pendingSave = null;
      sendSave(saved, owner);
    }, 1500),
  };
}

// Отправить отложенное сохранение сразу (например, перед выходом из аккаунта).
function cloudFlush() {
  if (!pendingSave) return;
  clearTimeout(pendingSave.timer);
  sendSave(pendingSave.saved, pendingSave.owner);
  pendingSave = null;
}
