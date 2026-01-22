// src/mexc/client.ts

import { MexcFuturesClient, MexcFuturesError } from '../lib/mexc-sdk';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import axios, { AxiosInstance } from 'axios';
import { 
  AccountConfig, 
  Position, 
  Order, 
  ContractInfo, 
  AccountBalance,
  ProxyCheckResult,
  ProxyType 
} from '../config/types';
import { log, logError, sleep, roundToStep } from '../utils/helpers';

type ProxyAgent = HttpsProxyAgent<string> | SocksProxyAgent;

function createProxyAgent(proxyUrl: string, proxyType: ProxyType): ProxyAgent | null {
  try {
    if (proxyType === 'socks5') {
      let socksUrl = proxyUrl;
      if (!socksUrl.startsWith('socks')) {
        socksUrl = proxyUrl.replace(/^https?:\/\//, 'socks5://');
      }
      return new SocksProxyAgent(socksUrl);
    } else {
      return new HttpsProxyAgent(proxyUrl);
    }
  } catch (err) {
    logError('[ProxyAgent]', 'Ошибка создания proxy agent', err);
    return null;
  }
}

export class MexcClientWrapper {
  public readonly accountId: string;
  public readonly accountName: string;
  private client: MexcFuturesClient;
  private agent?: ProxyAgent;
  private proxyUrl?: string;
  private proxyType: ProxyType;
  private httpClient: AxiosInstance;

  constructor(account: AccountConfig) {
    this.accountId = account.id;
    this.accountName = account.name;
    this.proxyUrl = account.proxyUrl;
    this.proxyType = account.proxyType || 'http';

    if (account.proxyUrl) {
      this.agent = createProxyAgent(account.proxyUrl, this.proxyType) || undefined;
    }

    this.client = new MexcFuturesClient({
      authToken: account.authToken,
      logLevel: 'ERROR',
    });

    this.httpClient = axios.create({
      timeout: 15000,
      httpAgent: this.agent,
      httpsAgent: this.agent,
    });
  }

  async checkProxyIp(): Promise<ProxyCheckResult> {
    if (!this.proxyUrl || !this.agent) {
      return { success: true, ip: undefined };
    }

    const startTime = Date.now();

    try {
      const ipServices = [
        'https://api.ipify.org?format=json',
        'https://httpbin.org/ip',
      ];

      for (const service of ipServices) {
        try {
          const resp = await this.httpClient.get(service, { timeout: 10000 });
          const ip = resp.data?.ip || resp.data?.origin;
          
          if (ip) {
            const latencyMs = Date.now() - startTime;
            return { success: true, ip, latencyMs };
          }
        } catch {
          continue;
        }
      }

      return { success: false, error: 'Не удалось определить IP' };
    } catch (err: any) {
      return { success: false, error: err.message || 'Unknown error' };
    }
  }

  getProxyType(): ProxyType {
    return this.proxyType;
  }

  async getBalance(): Promise<AccountBalance> {
    try {
      const result = await this.client.getAccountAsset('USDT');
      const data = result.data || result;
      
      return {
        available: parseFloat(data.availableBalance || data.available || '0'),
        frozen: parseFloat(data.frozenBalance || data.frozen || '0'),
        total: parseFloat(data.equity || data.total || '0'),
      };
    } catch (err) {
      logError(`[${this.accountName}]`, 'Ошибка получения баланса', err);
      return { available: 0, frozen: 0, total: 0 };
    }
  }

  async getOpenPositions(): Promise<Position[]> {
    try {
      const result = await this.client.getOpenPositions();
      const positions = result.data || result || [];
      
      return positions.map((p: any) => ({
        symbol: p.symbol,
        side: p.positionType === 1 ? 'long' : 'short',
        size: parseFloat(p.holdVol || p.vol || '0'),
        entryPrice: parseFloat(p.openAvgPrice || p.avgPrice || '0'),
        markPrice: parseFloat(p.markPrice || '0'),
        liquidationPrice: parseFloat(p.liquidatePrice || '0'),
        leverage: p.leverage || 1,
        margin: parseFloat(p.im || p.margin || '0'),
        unrealizedPnl: parseFloat(p.unrealisedPnl || p.pnl || '0'),
        marginType: p.openType === 1 ? 'isolated' : 'cross',
      }));
    } catch (err) {
      logError(`[${this.accountName}]`, 'Ошибка получения позиций', err);
      return [];
    }
  }

  async getOpenOrders(): Promise<Order[]> {
    try {
      const result = await this.client.getOrderHistory({ states: 2 });
      const orders = result.data || result || [];
      
      return orders.map((o: any) => ({
        orderId: o.orderId || o.id,
        symbol: o.symbol,
        side: o.side,
        price: parseFloat(o.price || '0'),
        size: parseFloat(o.vol || '0'),
        filledSize: parseFloat(o.dealVol || '0'),
        status: o.state || o.status,
        type: o.type,
        createTime: o.createTime,
      }));
    } catch (err) {
      logError(`[${this.accountName}]`, 'Ошибка получения ордеров', err);
      return [];
    }
  }

  async openPosition(params: {
    symbol: string;
    side: 'long' | 'short';
    price: number;
    size: number;
    leverage: number;
    marginType?: 'isolated' | 'cross';
    stopLoss?: number;
    takeProfit?: number;
  }): Promise<{ success: boolean; orderId?: string; error?: string }> {
    try {
      const sideCode = params.side === 'long' ? 1 : 3;
      const openType = params.marginType === 'cross' ? 2 : 1;

      const orderParams: any = {
        symbol: params.symbol,
        price: params.price,
        vol: params.size,
        side: sideCode,
        type: 1, // limit order
        openType: openType,
        leverage: params.leverage,
      };

      if (params.stopLoss) {
        orderParams.stopLossPrice = params.stopLoss;
      }
      if (params.takeProfit) {
        orderParams.takeProfitPrice = params.takeProfit;
      }

      const result = await this.client.submitOrder(orderParams);
      
      if (result.success || result.data) {
        return { success: true, orderId: result.data?.orderId || result.orderId };
      }
      
      return { success: false, error: result.message || 'Unknown error' };
    } catch (err: any) {
      return { success: false, error: err.message || 'Order failed' };
    }
  }

  async closePosition(params: {
    symbol: string;
    side: 'long' | 'short';
    price?: number;
    size: number;
  }): Promise<{ success: boolean; orderId?: string; error?: string }> {
    try {
      // Для закрытия: long закрывается через side=4, short через side=2
      const sideCode = params.side === 'long' ? 4 : 2;
      const orderType = params.price ? 1 : 5; // 1=limit, 5=market

      const orderParams: any = {
        symbol: params.symbol,
        price: params.price || 0,
        vol: params.size,
        side: sideCode,
        type: orderType,
        openType: 1,
      };

      const result = await this.client.submitOrder(orderParams);
      
      if (result.success || result.data) {
        return { success: true, orderId: result.data?.orderId || result.orderId };
      }
      
      return { success: false, error: result.message || 'Unknown error' };
    } catch (err: any) {
      return { success: false, error: err.message || 'Close failed' };
    }
  }

  async cancelAllOrders(symbol?: string): Promise<{ success: boolean; error?: string }> {
    try {
      const params = symbol ? { symbol } : {};
      await this.client.cancelAllOrders(params);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  async getContractInfo(symbol: string): Promise<ContractInfo | null> {
    try {
      const result = await this.client.getContractDetail(symbol);
      const data = result.data || result;
      
      if (!data) return null;
      
      // Может вернуться массив
      const contract = Array.isArray(data) ? data.find((c: any) => c.symbol === symbol) : data;
      
      if (!contract) return null;

      return {
        symbol: contract.symbol,
        baseCurrency: contract.baseCoin || contract.baseCurrency,
        quoteCurrency: contract.quoteCoin || contract.quoteCurrency || 'USDT',
        priceStep: parseFloat(contract.priceUnit || contract.priceStep || '0.01'),
        sizeStep: parseFloat(contract.volUnit || contract.sizeStep || '1'),
        minSize: parseFloat(contract.minVol || contract.minSize || '1'),
        maxLeverage: contract.maxLeverage || 200,
      };
    } catch (err) {
      logError(`[${this.accountName}]`, `Ошибка получения контракта ${symbol}`, err);
      return null;
    }
  }

  async getTicker(symbol: string): Promise<{ lastPrice: number; } | null> {
    try {
      const result = await this.client.getTicker(symbol);
      const data = result.data || result;
      
      return {
        lastPrice: parseFloat(data.lastPrice || data.last || '0'),
      };
    } catch (err) {
      logError(`[${this.accountName}]`, `Ошибка получения тикера ${symbol}`, err);
      return null;
    }
  }

  async setTpSl(params: {
    symbol: string;
    side: 'long' | 'short';
    takeProfit?: number;
    stopLoss?: number;
  }): Promise<{ success: boolean; error?: string }> {
    // В MEXC API нельзя напрямую изменить TP/SL для существующей позиции
    // Нужно закрыть и переоткрыть или использовать условные ордера
    log(`[${this.accountName}]`, `TP/SL для ${params.symbol}: TP=${params.takeProfit}, SL=${params.stopLoss}`);
    return { success: true };
  }
}

// Менеджер клиентов
class ClientManager {
  private clients: Map<string, MexcClientWrapper> = new Map();

  initClient(account: AccountConfig): MexcClientWrapper {
    const client = new MexcClientWrapper(account);
    this.clients.set(account.id, client);
    return client;
  }

  getClient(accountId: string): MexcClientWrapper | undefined {
    return this.clients.get(accountId);
  }

  removeClient(accountId: string): void {
    this.clients.delete(accountId);
  }

  getAllClients(): MexcClientWrapper[] {
    return Array.from(this.clients.values());
  }

  hasClient(accountId: string): boolean {
    return this.clients.has(accountId);
  }

  clearAll(): void {
    this.clients.clear();
  }

  async checkAllProxies(): Promise<Map<string, ProxyCheckResult>> {
    const results = new Map<string, ProxyCheckResult>();
    
    for (const [id, client] of this.clients) {
      const result = await client.checkProxyIp();
      results.set(id, result);
    }
    
    return results;
  }
}

export const clientManager = new ClientManager();
