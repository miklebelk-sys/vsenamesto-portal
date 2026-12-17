'use strict';

/* Клиентский портал агентства «Всенаместо».
   Источник данных — только серверные /api/...: никаких демо-массивов и localStorage.
   Сеанс хранит браузер (cookie HttpOnly), JS его не читает и пароль не сохраняет. */

const state = {
  user: null,
  requests: [],
  selected: null,
  detail: null,
};

const STATUS_LABEL = { new: 'Новая', in_progress: 'В работе', done: 'Готово' };
const STATUS_ORDER = ['new', 'in_progress', 'done'];

// Поле сервера -> элемент формы, чтобы ошибку сервера показать рядом с полем.
const FIELD_IDS = {
  'login-form': { login: 'login', password: 'password' },
  'create-form': { title: 'title', body: 'body' },
  'message-form': { text: 'text' },
};

const $ = (id) => document.getElementById(id);
const clock = (value) => new Date(value * 1000).toLocaleString('ru-RU');

/* ---------- служебные сообщения ---------- */

function notice(text, isError = false) {
  const box = $('notice');
  box.textContent = text;
  box.dataset.error = String(isError);
}

function clearErrors() {
  document.querySelectorAll('.error').forEach((node) => { node.textContent = ''; });
}

function showError(formId, error) {
  const map = FIELD_IDS[formId] || {};
  const target = error.field && map[error.field] ? $(map[error.field] + '-error') : $(formId + '-error');
  if (!target) {
    notice(error.message, true);
    return;
  }
  target.textContent = error.message;
  const field = error.field && map[error.field] ? $(map[error.field]) : null;
  // Фокус ставим только видимому полю: скрытая панель не должна перехватывать фокус.
  if (field && field.offsetParent !== null) field.focus();
}

/* ---------- обращения к серверу ---------- */

async function api(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const options = {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: controller.signal,
    headers: {},
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch('/api' + path, options);
  } catch (error) {
    throw offlineError();
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }

  if (!response.ok) {
    // Успешным считаем только response.ok; при 401 закрываем кабинет и стираем данные.
    // 401 от /login — это неверные данные формы, а не истёкший сеанс.
    const loginRejected = path === '/login';
    if (response.status === 401 && !loginRejected) {
      closeCabinet();
      // /me при открытии страницы штатно отвечает 401, если сеанса ещё нет.
      if (path !== '/me') notice('Сеанс завершён. Войдите снова, чтобы увидеть заявки.');
    }
    const failure = new Error((data && data.error) || 'Сервер отклонил запрос. Попробуйте ещё раз.');
    failure.field = data && data.field;
    failure.status = response.status;
    failure.loginRejected = loginRejected;
    throw failure;
  }
  return data || {};
}

function offlineError() {
  const error = new Error('Сервер не отвечает. Проверьте окно с запущенным server.py и повторите действие.');
  error.offline = true;
  return error;
}

// Кнопка формы на время запроса: повторное нажатие невозможно, ввод сохранён.
// Возвращает {ok, error}, чтобы вызывающий код мог отреагировать на отказ сервера.
async function formAction(form, action) {
  clearErrors();
  const button = form.querySelector('button[type=submit]');
  if (button) button.disabled = true;
  try {
    await action();
    return { ok: true };
  } catch (error) {
    if (error.status === 401 && !error.loginRejected) notice('Сеанс завершён. Войдите снова.');
    else if (error.offline) notice(error.message, true);
    else showError(form.id, error);
    return { ok: false, error };
  } finally {
    if (button) button.disabled = false;
  }
}

/* ---------- вход и выход ---------- */

function showLogin() {
  $('auth-view').hidden = false;
  $('cabinet').hidden = true;
  $('logout').hidden = true;
  $('who').hidden = true;
  $('who').textContent = '';
  $('password').value = '';
}

// Полностью закрывает кабинет и убирает показанные данные предыдущего пользователя.
function closeCabinet() {
  state.user = null;
  state.requests = [];
  state.selected = null;
  state.detail = null;
  clearErrors();
  $('request-list').replaceChildren();
  $('messages').replaceChildren();
  $('history').replaceChildren();
  $('detail').hidden = true;
  $('create-panel').hidden = true;
  $('empty-panel').hidden = false;
  $('detail-title').textContent = '';
  $('detail-body').textContent = '';
  $('detail-owner').textContent = '';
  $('detail-number').textContent = 'Заявка';
  $('detail-status').textContent = '';
  $('detail-created').textContent = '';
  $('detail-updated').textContent = '';
  $('list-state').textContent = '';
  $('list-retry').hidden = true;
  $('filter').value = '';
  $('create-form').reset();
  $('message-form').reset();
  $('title-count').textContent = '0';
  $('body-count').textContent = '0';
  $('text-count').textContent = '0';
  showLogin();
}

function enterCabinet(user) {
  state.user = user;
  $('auth-view').hidden = true;
  $('cabinet').hidden = false;
  $('logout').hidden = false;
  $('who').hidden = false;
  $('who').textContent = user.label;
  $('password').value = '';

  // Новую заявку создаёт только клиент — сервер иначе ответит 403.
  const isOperator = user.role === 'operator';
  $('new-request').hidden = isOperator;
  $('cabinet-title').textContent = isOperator ? 'Заявки клиентов' : 'Мои заявки';
  $('cabinet-sub').textContent = isOperator
    ? 'Режим просмотра. Ответы и смену статуса выполняйте в окне оператора /operator.'
    : 'Заявки на организацию пространства и переписка с оператором.';
  $('examples-note').hidden = isOperator;
  $('examples-note').textContent = isOperator
    ? 'Заявки клиентов открываются для чтения. Смена статуса доступна только в окне /operator.'
    : 'Две исходные учебные заявки пришли из подготовленной базы — это примеры. '
      + 'Заявки для агентства «Всенаместо» создаются кнопкой «Новая заявка»; '
      + 'удалить или изменить примеры из кабинета нельзя.';
}

$('login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const button = $('login-submit');
  const label = button.textContent;
  formAction(event.currentTarget, async () => {
    button.textContent = 'Проверяем вход…';
    const data = await api('/login', {
      login: $('login').value.trim(),
      password: $('password').value,
    });
    enterCabinet(data.user);
    const ok = await loadRequests();
    if (ok) notice('Вы вошли в кабинет.');
  }).finally(() => { button.textContent = label; });
});

$('logout').addEventListener('click', async () => {
  const button = $('logout');
  button.disabled = true;
  try {
    await api('/logout', {});
    notice('Вы вышли из кабинета. Сеанс отозван на сервере.');
  } catch (error) {
    notice(error.message, true);
  } finally {
    closeCabinet();
    button.disabled = false;
    $('login').focus();
  }
});

/* ---------- список заявок ---------- */

function badge(status) {
  const span = document.createElement('span');
  span.className = 'badge';
  span.dataset.status = status;
  span.textContent = STATUS_LABEL[status] || status;
  return span;
}

function renderList() {
  const list = $('request-list');
  list.replaceChildren();
  const filter = $('filter').value;
  const visible = state.requests.filter((item) => !filter || item.status === filter);

  if (!visible.length) {
    $('list-state').textContent = state.requests.length
      ? 'С этим статусом заявок нет. Выберите «Все статусы» или создайте новую.'
      : 'Заявок пока нет. Создайте первую кнопкой «Новая заявка».';
    return;
  }

  $('list-state').textContent = filter
    ? 'Показано ' + visible.length + ' из ' + state.requests.length + '.'
    : 'Всего заявок: ' + visible.length + '.';

  for (const item of visible) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'request-item';
    button.dataset.id = String(item.id);
    button.setAttribute('aria-current', String(item.id === state.selected));

    const top = document.createElement('span');
    top.className = 'request-item-top';
    const number = document.createElement('span');
    number.className = 'request-number';
    number.textContent = '№ ' + item.id;
    top.append(number, badge(item.status));

    const title = document.createElement('strong');
    title.className = 'request-title';
    title.textContent = item.title;

    const meta = document.createElement('small');
    meta.textContent = 'Обновлена ' + clock(item.updated_at);

    button.append(top, title, meta);
    button.addEventListener('click', () => {
      openRequest(item.id).catch((error) => {
        if (error.status === 401) return;
        notice(error.message, true);
      });
    });
    list.append(button);
  }
}

// true — список получен с сервера; false — показана понятная ошибка.
async function loadRequests() {
  $('list-retry').hidden = true;
  $('list-state').textContent = 'Загружаем заявки…';
  try {
    const data = await api('/requests');
    state.requests = data.requests || [];
    renderList();
    return true;
  } catch (error) {
    state.requests = [];
    $('request-list').replaceChildren();
    if (error.status === 401) return false;
    $('list-state').textContent = 'Не удалось загрузить список: ' + error.message;
    $('list-retry').hidden = false;
    return false;
  }
}

$('list-retry').addEventListener('click', () => {
  loadRequests().catch((error) => notice(error.message, true));
});

$('filter').addEventListener('change', renderList);

/* ---------- панели правой колонки ---------- */

function showPanel(name) {
  $('empty-panel').hidden = name !== 'empty';
  $('create-panel').hidden = name !== 'create';
  $('detail').hidden = name !== 'detail';
}

/* ---------- новая заявка ---------- */

function updateCounts() {
  $('title-count').textContent = String($('title').value.trim().length);
  $('body-count').textContent = String($('body').value.trim().length);
  $('text-count').textContent = String($('text').value.trim().length);
}

$('title').addEventListener('input', updateCounts);
$('body').addEventListener('input', updateCounts);
$('text').addEventListener('input', updateCounts);

$('new-request').addEventListener('click', () => {
  state.selected = null;
  state.detail = null;
  renderList();
  showPanel('create');
  clearErrors();
  updateCounts();
  $('title').focus();
});

$('create-cancel').addEventListener('click', () => {
  clearErrors();
  showPanel(state.detail ? 'detail' : 'empty');
});

$('create-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  clearErrors();

  const title = $('title').value.trim();
  const body = $('body').value.trim();
  let firstInvalid = null;

  if (title.length < 3 || title.length > 80) {
    $('title-error').textContent = 'Тема: от 3 до 80 символов после удаления пробелов.';
    firstInvalid = firstInvalid || $('title');
  }
  if (body.length < 10 || body.length > 2000) {
    $('body-error').textContent = 'Описание: от 10 до 2000 символов после удаления пробелов.';
    firstInvalid = firstInvalid || $('body');
  }
  if (firstInvalid) {
    firstInvalid.focus();
    return;
  }

  formAction(form, async () => {
    // Владельца и статус new задаёт сервер: отправляем только тему и описание.
    const data = await api('/requests', { title, body });
    form.reset();
    updateCounts();
    await loadRequests();
    await openRequest(data.id);
    notice('Заявка № ' + data.id + ' создана и сохранена на сервере.');
  });
});

/* ---------- открытая заявка ---------- */

function renderDetail(data) {
  const request = data.request;
  state.selected = request.id;
  state.detail = data;

  $('detail-number').textContent = 'Заявка № ' + request.id;
  $('detail-title').textContent = request.title;
  $('detail-status').textContent = STATUS_LABEL[request.status] || request.status;
  $('detail-status').dataset.status = request.status;
  $('detail-owner').textContent = 'Заявитель: ' + request.owner_label;
  $('detail-body').textContent = request.body;
  $('detail-created').textContent = clock(request.created_at);
  $('detail-updated').textContent = clock(request.updated_at);

  const current = STATUS_ORDER.indexOf(request.status);
  $('status-track').querySelectorAll('li').forEach((item, index) => {
    item.classList.toggle('is-past', index < current);
    item.classList.toggle('is-current', index === current);
  });

  const history = $('history');
  history.replaceChildren();
  for (const entry of data.history || []) {
    const item = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = STATUS_LABEL[entry.status] || entry.status;
    const meta = document.createElement('span');
    meta.textContent = ' · ' + entry.actor_label + ' · ' + clock(entry.created_at);
    item.append(name, meta);
    history.append(item);
  }
  if (!history.children.length) {
    const item = document.createElement('li');
    item.className = 'hint';
    item.textContent = 'История пока пуста.';
    history.append(item);
  }

  const messages = $('messages');
  messages.replaceChildren();
  if (!(data.messages || []).length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'Сообщений пока нет. Задайте вопрос по заявке — оператор ответит здесь.';
    messages.append(empty);
  }
  for (const message of data.messages || []) {
    const article = document.createElement('article');
    article.className = 'message' + (message.author_role === 'operator' ? ' is-operator' : '');
    const head = document.createElement('div');
    head.className = 'message-head';
    const author = document.createElement('strong');
    author.textContent = message.author_label;
    const role = document.createElement('span');
    role.className = 'message-role';
    // Подпись автора уже говорит «Оператор», поэтому здесь — сторона переписки.
    role.textContent = message.author_role === 'operator' ? 'агентство' : 'клиент';
    const time = document.createElement('small');
    time.textContent = clock(message.created_at);
    head.append(author, role, time);
    const text = document.createElement('p');
    // Текст сообщения выводится как текст: разметка и код не исполняются.
    text.textContent = message.text;
    article.append(head, text);
    messages.append(article);
  }

  // Переписка закрыта после «Готово». Кабинет оператора — только просмотр:
  // ответы и смену статуса он выполняет в окне /operator.
  const isOperator = state.user && state.user.role === 'operator';
  const closed = request.status === 'done';
  $('message-form').hidden = closed || isOperator;
  $('closed').hidden = !closed && !isOperator;
  if (closed) {
    $('closed').textContent = 'Заявка завершена. Переписка доступна только для чтения.';
  } else if (isOperator) {
    $('closed').textContent = 'Режим просмотра. Ответить клиенту и сменить статус можно в окне /operator.';
  }
  showPanel('detail');
  renderList();
}

async function openRequest(id) {
  // Понятное состояние «идёт запрос»: пользователь видит, что клик сработал.
  notice('Открываем заявку № ' + id + '…');
  try {
    const data = await api('/requests/' + id);
    renderDetail(data);
  } finally {
    // Служебная подсказка не должна перекрывать ни успех, ни ошибку.
    if ($('notice').textContent === 'Открываем заявку № ' + id + '…') notice('');
  }
  if (window.matchMedia('(max-width: 900px)').matches) {
    $('detail').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}

/* ---------- сообщение ---------- */

$('message-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const target = state.selected;
  if (!target) return;
  clearErrors();

  const text = $('text').value.trim();
  if (text.length < 1 || text.length > 1000) {
    $('text-error').textContent = 'Сообщение: от 1 до 1000 символов после удаления пробелов.';
    $('text').focus();
    return;
  }

  const result = await formAction(form, async () => {
    await api('/requests/' + target + '/messages', { text });
    // Очищаем поле только после успешного сохранения.
    form.reset();
    updateCounts();
    await openRequest(target);
    notice('Сообщение отправлено.');
  });

  // Заявку могли завершить, пока клиент писал: покажем актуальный статус и закроем форму.
  if (!result.ok && result.error && result.error.status === 409) {
    try {
      await openRequest(target);
      notice(result.error.message, true);
    } catch (error) {
      if (error.status !== 401) notice(error.message, true);
    }
  }
});

/* ---------- обновление ---------- */

// true — всё получено; false — ошибка уже показана рядом со списком.
async function refresh() {
  const ok = await loadRequests();
  if (!ok) return false;
  if (state.selected && state.requests.some((item) => item.id === state.selected)) {
    try {
      await openRequest(state.selected);
    } catch (error) {
      if (error.status === 404) {
        state.selected = null;
        state.detail = null;
        showPanel('empty');
      } else if (error.status !== 401) {
        notice(error.message, true);
      }
      return false;
    }
  }
  return true;
}

$('refresh').addEventListener('click', async () => {
  const button = $('refresh');
  button.disabled = true;
  const label = button.textContent;
  button.textContent = 'Обновляем…';
  try {
    const ok = await refresh();
    if (ok) notice('Обновлено в ' + new Date().toLocaleTimeString('ru-RU') + '.');
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
});

/* ---------- старт: проверка действующего сеанса ---------- */

window.addEventListener('DOMContentLoaded', () => {
  api('/me')
    .then(async (data) => {
      enterCabinet(data.user);
      await loadRequests();
    })
    .catch((error) => {
      closeCabinet();
      if (error.status !== 401) notice(error.message, true);
    });
});
