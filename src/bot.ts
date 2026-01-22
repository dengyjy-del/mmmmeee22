// src/bot.ts
// Главный файл бота MEXC Copy Trader

import { Telegraf, Context, Markup } from 'telegraf';
import * as dotenv from 'dotenv';
import { configStorage } from './config/storage';
import { clientManager } from './mexc/client';
import {
  mainMenuKeyboard,
  accountsMenuKeyboard,
  settingsMenuKeyboard,
  helpKeyboard,
  backKeyboard,
} from './telegram/keyboards';
import {
  getSession,
  resetSession,
  showAccountsList,
  showAccountDetails,
  startAddAccount,
  handleAccountInput,
  toggleAccountEnabled,
  setMasterAccount,
  showDeleteConfirmation,
  deleteAccount,
  showAccountBalance,
  showAccountPositions,
} from './telegram/handlers/accounts';
import {
  handleOpenPositionCommand,
  handleClosePositionCommand,
  showTpSlMenu,
  startTpInput,
  startSlInput,
  startBothTpSlInput,
  handleTpSlInput,
  showAllPositions,
  handleClosePositionCallback,
  closeAllPositions,
  showAllOrders,
} from './telegram/handlers/trading';
import {
  showSettingsMenu,
  showDelaysSettings,
  showPriceDeviationSettings,
  showLeverageSpreadSettings,
  showCopyModes,
  toggleCopyMode,
  showSignalsSettings,
  handleSettingsInput,
} from './telegram/handlers/settings';
import {
  processSignalText,
} from './telegram/handlers/signals';
import { formatUsd, log, logError, safeMarkdown } from './utils/helpers';

dotenv.config();

// Тип для режимов копирования
type CopyModeType = 'copyOpenPositions' | 'copyClosePositions' | 'copyTpSl' | 'signalsEnabled';
const validCopyModes: CopyModeType[] = ['copyOpenPositions', 'copyClosePositions', 'copyTpSl', 'signalsEnabled'];

// ==============================
// ИНИЦИАЛИЗАЦИЯ
// ==============================

const config = configStorage.getConfig();

// Получаем токен из конфига или .env
const BOT_TOKEN = config.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;

// Получаем список разрешённых пользователей
// Можно указать несколько ID через запятую: TELEGRAM_USER_IDS=123456789,987654321
let AUTH_USER_IDS = configStorage.getTelegramUserIds();

// Если в конфиге пусто, пробуем загрузить из .env
if (AUTH_USER_IDS.length === 0) {
  const envIds = process.env.TELEGRAM_USER_IDS || process.env.TELEGRAM_USER_ID;
  if (envIds) {
    AUTH_USER_IDS = envIds.split(',').map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
    // Сохраняем в конфиг
    AUTH_USER_IDS.forEach(id => configStorage.addTelegramUserId(id));
  }
}

if (!BOT_TOKEN) {
  console.error('❌ TELEGRAM_BOT_TOKEN не задан! Укажите в .env или config.json');
  process.exit(1);
}

if (AUTH_USER_IDS.length === 0) {
  console.error('❌ TELEGRAM_USER_IDS не заданы! Укажите в .env (через запятую) или config.json');
  console.error('   Пример: TELEGRAM_USER_IDS=630046207,123456789');
  process.exit(1);
}

// Сохраняем токен в конфиг если был из .env
if (!config.telegramBotToken && process.env.TELEGRAM_BOT_TOKEN) {
  configStorage.setTelegramToken(process.env.TELEGRAM_BOT_TOKEN);
}

const bot = new Telegraf(BOT_TOKEN);

// ==============================
// MIDDLEWARE: ПРОВЕРКА АВТОРИЗАЦИИ
// ==============================

bot.use(async (ctx: Context, next: () => Promise<void>) => {
  const userId = ctx.from?.id;
  
  if (!userId || !configStorage.isUserAuthorized(userId)) {
    log('[Auth]', `⚠️ Неавторизованный доступ от user ${userId}`);
    return; // Игнорируем сообщения от неавторизованных пользователей
  }
  
  await next();
});

// ==============================
// КОМАНДА /start
// ==============================

bot.start(async (ctx: Context) => {
  const accounts = configStorage.getAccounts();
  const settings = configStorage.getSettings();
  
  let statusText = '📊 *MEXC Copy Trader*\n\n';
  
  if (accounts.length === 0) {
    statusText += '⚠️ Нет добавленных аккаунтов.\n';
    statusText += 'Нажмите "Аккаунты" → "Добавить аккаунт"\n\n';
  } else {
    const enabled = accounts.filter(a => a.enabled).length;
    const master = accounts.find(a => a.isMaster);
    statusText += `✅ Аккаунтов: ${enabled}/${accounts.length}\n`;
    if (master) {
      statusText += `👑 Мастер: ${safeMarkdown(master.name)}\n`;
    }
    statusText += '\n';
  }
  
  statusText += '*Настройки:*\n';
  statusText += `• Задержки: ${settings.delayMinMs}-${settings.delayMaxMs} мс\n`;
  statusText += `• Отклонение цены: ±${settings.priceDeviationPercent}%\n`;
  statusText += `• Разброс плеча: 0-${settings.leverageSpread}\n`;
  statusText += `• Сигналы: ${settings.signalsEnabled ? '✅' : '❌'}\n`;
  
  await ctx.reply(statusText, {
    parse_mode: 'Markdown',
    reply_markup: mainMenuKeyboard().reply_markup,
  });
});

// ==============================
// КОМАНДА /help
// ==============================

bot.command('help', async (ctx: Context) => {
  const text = '📖 *Справка по боту*\n\n' +
    '*Быстрые команды:*\n' +
    '`/s btc 95000 100 20` — Шорт BTC\n' +
    '`/l eth 3500 50 10` — Лонг ETH\n' +
    '`/cl btc` — Закрыть BTC по рынку\n' +
    '`/cl btc 96000` — Закрыть BTC по 96000\n\n' +
    '*Формат команды:*\n' +
    '`/s|l TICKER PRICE USD LEVERAGE`\n\n' +
    '*Управление:*\n' +
    '/start — Главное меню\n' +
    '/help — Эта справка\n' +
    '/proxy — Проверка прокси';
  
  await ctx.reply(text, {
    parse_mode: 'Markdown',
    reply_markup: helpKeyboard().reply_markup,
  });
});

// ==============================
// КОМАНДА /proxy
// ==============================

bot.command('proxy', async (ctx: Context) => {
  const accounts = configStorage.getAccounts();
  
  if (accounts.length === 0) {
    await ctx.reply('⚠️ Нет добавленных аккаунтов');
    return;
  }
  
  let text = '🌐 *Проверка прокси*\n\n';
  
  for (const account of accounts) {
    const client = clientManager.getClient(account.id);
    
    if (!client) {
      text += `❓ ${account.name}: клиент не инициализирован\n`;
      continue;
    }
    
    const proxyType = client.getProxyType();
    const result = await client.checkProxyIp();
    
    if (result.success) {
      text += `✅ ${account.name} [${proxyType}]: ${result.ip} (${result.latencyMs}ms)\n`;
      configStorage.updateProxyStatus(account.id, result.ip || null, true);
    } else {
      text += `❌ ${account.name} [${proxyType}]: ${result.error}\n`;
      configStorage.updateProxyStatus(account.id, null, false);
    }
  }
  
  await ctx.reply(text, { parse_mode: 'Markdown' });
});

// ==============================
// КОМАНДЫ ТОРГОВЛИ
// ==============================

// /s TICKER PRICE POSITION_USD LEVERAGE - Открыть шорт
bot.command('s', async (ctx: Context) => {
  const args = (ctx.message as any)?.text?.split(/\s+/).slice(1) || [];
  await handleOpenPositionCommand(ctx, 'short', args);
});

// /l TICKER PRICE POSITION_USD LEVERAGE - Открыть лонг
bot.command('l', async (ctx: Context) => {
  const args = (ctx.message as any)?.text?.split(/\s+/).slice(1) || [];
  await handleOpenPositionCommand(ctx, 'long', args);
});

// /cl TICKER [PRICE] - Закрыть позицию
bot.command('cl', async (ctx: Context) => {
  const args = (ctx.message as any)?.text?.split(/\s+/).slice(1) || [];
  await handleClosePositionCommand(ctx, args);
});

// ==============================
// CALLBACK HANDLERS - МЕНЮ
// ==============================

bot.action('menu_main', async (ctx: Context) => {
  await ctx.answerCbQuery();
  const accounts = configStorage.getAccounts();
  const settings = configStorage.getSettings();
  
  let statusText = '📊 *MEXC Copy Trader*\n\n';
  statusText += `✅ Аккаунтов: ${accounts.filter(a => a.enabled).length}/${accounts.length}\n`;
  statusText += `⚙️ Сигналы: ${settings.signalsEnabled ? 'включены' : 'выключены'}\n`;
  
  await ctx.editMessageText(statusText, {
    parse_mode: 'Markdown',
    reply_markup: mainMenuKeyboard().reply_markup,
  });
});

bot.action('menu_accounts', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showAccountsList(ctx);
});

bot.action('menu_settings', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showSettingsMenu(ctx);
});

bot.action('menu_positions', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showAllPositions(ctx);
});

bot.action('menu_orders', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showAllOrders(ctx);
});

bot.action('menu_balance', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showAllBalances(ctx);
});

bot.action('menu_stats', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showStats(ctx);
});

bot.action('menu_help', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await ctx.editMessageText('📖 *Справка*\n\nВыберите раздел:', {
    parse_mode: 'Markdown',
    reply_markup: helpKeyboard().reply_markup,
  });
});

// ==============================
// CALLBACK HANDLERS - АККАУНТЫ
// ==============================

bot.action(/^acc_view_(.+)$/, async (ctx: Context) => {
  await ctx.answerCbQuery();
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await showAccountDetails(ctx, accountId);
});

bot.action('acc_add', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await startAddAccount(ctx);
});

bot.action(/^acc_enable_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await toggleAccountEnabled(ctx, accountId, true);
});

bot.action(/^acc_disable_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await toggleAccountEnabled(ctx, accountId, false);
});

bot.action(/^acc_setmaster_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await setMasterAccount(ctx, accountId);
});

bot.action(/^acc_delete_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await showDeleteConfirmation(ctx, accountId);
});

bot.action(/^acc_confirm_delete_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await deleteAccount(ctx, accountId);
});

bot.action(/^acc_balance_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await showAccountBalance(ctx, accountId);
});

bot.action(/^acc_positions_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await showAccountPositions(ctx, accountId);
});

bot.action(/^acc_proxy_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (accountId) await showProxySettings(ctx, accountId);
});

bot.action(/^acc_proxy_type_(.+)_(.+)$/, async (ctx: Context) => {
  const match = ctx.match as RegExpMatchArray;
  const accountId = match?.[1];
  const proxyType = match?.[2] as 'http' | 'socks5';
  
  if (accountId && proxyType) {
    configStorage.updateAccount(accountId, { proxyType });
    // Переинициализируем клиент с новым типом прокси
    const account = configStorage.getAccountById(accountId);
    if (account) {
      clientManager.removeClient(accountId);
      clientManager.initClient(account);
    }
    await ctx.answerCbQuery(`Тип прокси изменён на ${proxyType.toUpperCase()}`);
    await showProxySettings(ctx, accountId);
  }
});

bot.action(/^acc_proxy_check_(.+)$/, async (ctx: Context) => {
  const accountId = (ctx.match as RegExpMatchArray)?.[1];
  if (!accountId) return;

  await ctx.answerCbQuery('Проверка прокси...');
  
  const client = clientManager.getClient(accountId);
  if (!client) {
    await ctx.answerCbQuery('Клиент не инициализирован');
    return;
  }

  const result = await client.checkProxyIp();
  
  if (result.success) {
    await ctx.answerCbQuery(`✅ IP: ${result.ip} (${result.latencyMs}ms)`);
  } else {
    await ctx.answerCbQuery(`❌ Ошибка: ${result.error}`);
  }

  await showProxySettings(ctx, accountId);
});

// ==============================
// CALLBACK HANDLERS - НАСТРОЙКИ
// ==============================

bot.action('settings_delays', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showDelaysSettings(ctx);
});

bot.action('settings_price_deviation', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showPriceDeviationSettings(ctx);
});

bot.action('settings_leverage_spread', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showLeverageSpreadSettings(ctx);
});

bot.action('settings_copy_modes', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showCopyModes(ctx);
});

// ИСПРАВЛЕНО: Добавлена проверка типа mode
bot.action(/^toggle_copy_(.+)$/, async (ctx: Context) => {
  const mode = (ctx.match as RegExpMatchArray)?.[1];
  if (mode && validCopyModes.includes(mode as CopyModeType)) {
    await toggleCopyMode(ctx, mode as CopyModeType);
  }
});

bot.action('settings_signals', async (ctx: Context) => {
  await ctx.answerCbQuery();
  await showSignalsSettings(ctx);
});

// Настройка задержек
bot.action(/^set_delay_min_(.+)$/, async (ctx: Context) => {
  const value = parseInt((ctx.match as RegExpMatchArray)?.[1] || '0', 10);
  configStorage.updateSettings({ delayMinMs: value });
  await ctx.answerCbQuery(`Мин. задержка: ${value}ms`);
  await showDelaysSettings(ctx);
});

bot.action(/^set_delay_max_(.+)$/, async (ctx: Context) => {
  const value = parseInt((ctx.match as RegExpMatchArray)?.[1] || '0', 10);
  configStorage.updateSettings({ delayMaxMs: value });
  await ctx.answerCbQuery(`Макс. задержка: ${value}ms`);
  await showDelaysSettings(ctx);
});

bot.action(/^set_price_dev_(.+)$/, async (ctx: Context) => {
  const value = parseFloat((ctx.match as RegExpMatchArray)?.[1] || '0');
  configStorage.updateSettings({ priceDeviationPercent: value });
  await ctx.answerCbQuery(`Отклонение цены: ±${value}%`);
  await showPriceDeviationSettings(ctx);
});

bot.action(/^set_lev_spread_(.+)$/, async (ctx: Context) => {
  const value = parseInt((ctx.match as RegExpMatchArray)?.[1] || '0', 10);
  configStorage.updateSettings({ leverageSpread: value });
  await ctx.answerCbQuery(`Разброс плеча: ${value}`);
  await showLeverageSpreadSettings(ctx);
});

// ==============================
// CALLBACK HANDLERS - TP/SL
// ==============================

bot.action(/^set_tpsl_(.+)_(.+)$/, async (ctx: Context) => {
  await ctx.answerCbQuery();
  const match = ctx.match as RegExpMatchArray;
  const symbol = match?.[1];
  const side = match?.[2];
  if (symbol && side) await showTpSlMenu(ctx, symbol, side);
});

bot.action(/^input_tp_(.+)_(.+)$/, async (ctx: Context) => {
  await ctx.answerCbQuery();
  const match = ctx.match as RegExpMatchArray;
  const symbol = match?.[1];
  const side = match?.[2];
  if (symbol && side) await startTpInput(ctx, symbol, side);
});

bot.action(/^input_sl_(.+)_(.+)$/, async (ctx: Context) => {
  await ctx.answerCbQuery();
  const match = ctx.match as RegExpMatchArray;
  const symbol = match?.[1];
  const side = match?.[2];
  if (symbol && side) await startSlInput(ctx, symbol, side);
});

bot.action(/^input_both_(.+)_(.+)$/, async (ctx: Context) => {
  await ctx.answerCbQuery();
  const match = ctx.match as RegExpMatchArray;
  const symbol = match?.[1];
  const side = match?.[2];
  if (symbol && side) await startBothTpSlInput(ctx, symbol, side);
});

// ==============================
// CALLBACK HANDLERS - ПОЗИЦИИ
// ==============================

bot.action(/^close_pos_(.+)$/, async (ctx: Context) => {
  const symbol = (ctx.match as RegExpMatchArray)?.[1];
  if (symbol) await handleClosePositionCallback(ctx, symbol);
});

bot.action('close_all_positions', async (ctx: Context) => {
  await closeAllPositions(ctx);
});

// Управление позицией (TP/SL меню)
bot.action(/^pos_manage_(.+)_(.+)$/, async (ctx: Context) => {
  await ctx.answerCbQuery();
  const match = ctx.match as RegExpMatchArray;
  const symbol = match?.[1];
  const side = match?.[2];
  
  if (symbol && side) {
    await showTpSlMenu(ctx, symbol, side);
  }
});

// ==============================
// CALLBACK HANDLERS - СПРАВКА
// ==============================

bot.action('help_commands', async (ctx: Context) => {
  await ctx.answerCbQuery();
  
  const text = '📝 *Команды бота*\n\n' +
    '*Торговые команды:*\n' +
    '`/s TICKER PRICE USD LEV`\n' +
    'Открыть SHORT позицию\n\n' +
    '`/l TICKER PRICE USD LEV`\n' +
    'Открыть LONG позицию\n\n' +
    '`/cl TICKER [PRICE]`\n' +
    'Закрыть позицию (по рынку или по цене)\n\n' +
    '*Параметры:*\n' +
    '• TICKER - тикер монеты (btc, eth, sol)\n' +
    '• PRICE - цена входа/выхода\n' +
    '• USD - размер позиции в USD\n' +
    '• LEV - плечо (1-200)\n\n' +
    '*Примеры:*\n' +
    '`/s btc 95000 100 20`\n' +
    'Шорт BTC по 95000, позиция 100$, 20x\n\n' +
    '`/l eth 3500 50 10`\n' +
    'Лонг ETH по 3500, позиция 50$, 10x\n\n' +
    '`/cl btc 96000`\n' +
    'Закрыть BTC по 96000\n\n' +
    '`/cl eth`\n' +
    'Закрыть ETH по рынку';

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: backKeyboard('menu_help').reply_markup,
  });
});

bot.action('help_setup', async (ctx: Context) => {
  await ctx.answerCbQuery();
  
  const text = '⚙️ *Настройка бота*\n\n' +
    '*1. Добавьте аккаунты*\n' +
    'Меню → Аккаунты → Добавить\n' +
    'Вам понадобится WEB токен из браузера\n\n' +
    '*Как получить токен:*\n' +
    '1. Откройте futures.mexc.com\n' +
    '2. Нажмите F12 (DevTools)\n' +
    '3. Вкладка Network\n' +
    '4. Сделайте любое действие\n' +
    '5. Найдите заголовок authorization\n' +
    '6. Скопируйте значение (WEB...)\n\n' +
    '*2. Настройте прокси (опционально)*\n' +
    'Для каждого аккаунта можно задать\n' +
    'свой прокси для защиты\n\n' +
    '*3. Установите мастер-аккаунт*\n' +
    'Позиции мастера будут копироваться\n' +
    'на остальные аккаунты';

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: backKeyboard('menu_help').reply_markup,
  });
});

bot.action('help_examples', async (ctx: Context) => {
  await ctx.answerCbQuery();
  
  const text = '📌 *Примеры использования*\n\n' +
    '*Шорт BTC по 95000:*\n' +
    '`/s btc 95000 100 20`\n' +
    '• 100 USD позиция\n' +
    '• 20x плечо\n\n' +
    '*Лонг ETH по 3500:*\n' +
    '`/l eth 3500 50 10`\n' +
    '• 50 USD позиция\n' +
    '• 10x плечо\n\n' +
    '*Закрыть BTC по рынку:*\n' +
    '`/cl btc`\n\n' +
    '*Закрыть ETH лимитом:*\n' +
    '`/cl eth 3600`\n\n' +
    '*Пересылка сигнала:*\n' +
    'Просто перешлите сообщение с сигналом\n' +
    'Бот автоматически распознает формат';

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: backKeyboard('menu_help').reply_markup,
  });
});

// ==============================
// ОБРАБОТКА ТЕКСТОВЫХ СООБЩЕНИЙ
// ==============================

bot.on('text', async (ctx: Context) => {
  const userId = ctx.from?.id;
  if (!userId) return;

  const text = (ctx.message as any)?.text || '';
  const session = getSession(userId);

  // Проверяем, ожидаем ли ввод настроек
  if (session.state === 'waiting_setting_value') {
    await handleSettingsInput(ctx, text);
    return;
  }

  // Проверяем, ожидаем ли ввод данных аккаунта
  if (session.state === 'waiting_account_name' ||
      session.state === 'waiting_auth_token' ||
      session.state === 'waiting_proxy' ||
      session.state === 'waiting_max_position' ||
      session.state === 'waiting_leverage_min' ||
      session.state === 'waiting_leverage_max') {
    await handleAccountInput(ctx, text);
    return;
  }

  // Проверяем, ожидаем ли ввод TP/SL
  if (session.state === 'waiting_tp_price' ||
      session.state === 'waiting_sl_price') {
    await handleTpSlInput(ctx, text);
    return;
  }

  // Проверяем, это сигнал для обработки
  const settings = configStorage.getSettings();
  if (settings.signalsEnabled) {
    const signalResult = await processSignalText(ctx, text);
    if (signalResult) return; // Сигнал обработан
  }

  // Неизвестная команда
  await ctx.reply(
    '❓ Неизвестная команда.\n\n' +
    'Используйте /start для главного меню\n' +
    'или /help для справки.'
  );
});

// ==============================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ==============================

async function showProxySettings(ctx: Context, accountId: string): Promise<void> {
  const account = configStorage.getAccountById(accountId);

  if (!account) {
    await ctx.answerCbQuery('Аккаунт не найден');
    return;
  }

  let text = `🌐 *Настройки прокси: ${safeMarkdown(account.name)}*\n\n`;
  
  if (account.proxyUrl) {
    text += `📍 URL: \`${account.proxyUrl.substring(0, 50)}...\`\n`;
    text += `🔧 Тип: ${account.proxyType || 'http'}\n`;
    text += `✅ Статус: ${account.proxyWorking ? 'работает' : 'не проверено'}\n`;
    if (account.proxyIp) {
      text += `🔹 IP: ${account.proxyIp}\n`;
    }
  } else {
    text += '⚠️ Прокси не настроен\n';
  }

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('HTTP', `acc_proxy_type_${accountId}_http`),
      Markup.button.callback('SOCKS5', `acc_proxy_type_${accountId}_socks5`),
    ],
    [
      Markup.button.callback('🔄 Проверить', `acc_proxy_check_${accountId}`),
    ],
    [
      Markup.button.callback('🔙 Назад', `acc_view_${accountId}`),
    ],
  ]);

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: keyboard.reply_markup,
  });
}

async function showAllBalances(ctx: Context): Promise<void> {
  const accounts = configStorage.getEnabledAccounts();
  
  if (accounts.length === 0) {
    await ctx.editMessageText('⚠️ Нет активных аккаунтов', {
      reply_markup: backKeyboard('menu_main').reply_markup,
    });
    return;
  }

  let text = '💰 *Балансы аккаунтов*\n\n';

  for (const acc of accounts) {
    const client = clientManager.getClient(acc.id);
    if (!client) {
      text += `❓ ${acc.name}: клиент не инициализирован\n\n`;
      continue;
    }

    try {
      const balance = await client.getBalance();
      const masterMark = acc.isMaster ? ' 👑' : '';
      text += `*${safeMarkdown(acc.name)}*${masterMark}:\n`;
      text += `  💵 Доступно: ${formatUsd(balance.available)}\n`;
      text += `  🔒 Заморожено: ${formatUsd(balance.frozen)}\n`;
      text += `  📊 Всего: ${formatUsd(balance.total)}\n\n`;
    } catch (err) {
      text += `❌ ${acc.name}: ошибка получения баланса\n\n`;
    }
  }
  
  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: backKeyboard('menu_main').reply_markup,
  });
}

async function showStats(ctx: Context): Promise<void> {
  const accounts = configStorage.getAccounts();
  const settings = configStorage.getSettings();
  const userIds = configStorage.getTelegramUserIds();
  
  let text = '📊 *Статистика бота*\n\n';
  text += `*Аккаунты:*\n`;
  text += `├ Всего: ${accounts.length}\n`;
  text += `├ Активных: ${accounts.filter(a => a.enabled).length}\n`;
  text += `└ С прокси: ${accounts.filter(a => a.proxyUrl).length}\n\n`;
  
  text += `*Авторизованные пользователи:*\n`;
  text += `└ ${userIds.length} чел.\n\n`;
  
  text += `*Текущие настройки:*\n`;
  text += `├ Задержки: ${settings.delayMinMs}-${settings.delayMaxMs}ms\n`;
  text += `├ Отклонение цены: ±${settings.priceDeviationPercent}%\n`;
  text += `├ Разброс плеча: 0-${settings.leverageSpread}\n`;
  text += `└ Сигналы: ${settings.signalsEnabled ? 'ВКЛ' : 'ВЫКЛ'}\n`;
  
  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: backKeyboard('menu_main').reply_markup,
  });
}

// ==============================
// ИНИЦИАЛИЗАЦИЯ КЛИЕНТОВ
// ==============================

function initializeClients(): void {
  const accounts = configStorage.getAccounts();
  
  if (accounts.length === 0) {
    console.log('ℹ️ Нет аккаунтов для инициализации');
    return;
  }

  console.log(`🔄 Инициализация ${accounts.length} аккаунтов...`);

  for (const account of accounts) {
    try {
      clientManager.initClient(account);
      console.log(`✅ ${account.name}: инициализирован`);
    } catch (err) {
      console.error(`❌ ${account.name}: ошибка инициализации`, err);
    }
  }

  console.log(`✅ Инициализировано клиентов: ${clientManager.getAllClients().length}`);
}

// ==============================
// ЗАПУСК БОТА
// ==============================

// Обработка ошибок
bot.catch((err: any, ctx: Context) => {
  logError('[Bot]', 'Ошибка обработки сообщения', err);
});

// Инициализация
initializeClients();

// Запуск
bot.launch()
  .then(() => {
    console.log('🚀 Бот запущен!');
    console.log(`👤 Авторизованные пользователи: ${AUTH_USER_IDS.join(', ')}`);
  })
  .catch((err) => {
    console.error('❌ Ошибка запуска бота:', err);
    process.exit(1);
  });

// Graceful stop
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
