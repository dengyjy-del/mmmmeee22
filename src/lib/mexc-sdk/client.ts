// src/lib/mexc-sdk/client.ts

import axios, { AxiosInstance } from "axios";
import { MexcFuturesError, MexcApiError, MexcNetworkError } from "./errors";

const DEFAULT_HEADERS = {
  accept: "*/*",
  "accept-language": "en-US,en;q=0.9",
  "content-type": "application/json",
  origin: "https://www.mexc.com",
  referer: "https://www.mexc.com/",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

export interface MexcFuturesSDKConfig {
  authToken: string;
  baseURL?: string;
  timeout?: number;
  logLevel?: string;
}

export class MexcFuturesSDK {
  private httpClient: AxiosInstance;
  private config: MexcFuturesSDKConfig;

  constructor(config: MexcFuturesSDKConfig) {
    this.config = config;

    this.httpClient = axios.create({
      baseURL: config.baseURL || "https://futures.mexc.com/api/v1",
      timeout: config.timeout || 30000,
      headers: {
        ...DEFAULT_HEADERS,
        authorization: config.authToken,
      },
    });

    this.httpClient.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response) {
          throw new MexcApiError(
            error.response.data?.message || error.message,
            error.response.data?.code || error.response.status,
            error.response.status,
            error.config?.url,
            error.config?.method
          );
        }
        throw new MexcNetworkError(error.message, error);
      }
    );
  }

  /**
   * Получить баланс по валюте
   */
  async getAccountAsset(currency: string): Promise<any> {
    const response = await this.httpClient.get(`/private/account/asset/${currency}`);
    return response.data;
  }

  /**
   * Получить открытые позиции
   */
  async getOpenPositions(symbol?: string): Promise<any> {
    const params = symbol ? { symbol } : {};
    const response = await this.httpClient.get("/private/position/open_positions", { params });
    return response.data;
  }

  /**
   * Получить историю ордеров
   */
  async getOrderHistory(params: {
    symbol?: string;
    states?: number;
    category?: number;
    start_time?: number;
    end_time?: number;
    page_num?: number;
    page_size?: number;
  }): Promise<any> {
    const response = await this.httpClient.get("/private/order/list/history_orders", { params });
    return response.data;
  }

  /**
   * Отправить ордер
   */
  async submitOrder(params: {
    symbol: string;
    price: number;
    vol: number;
    side: number; // 1=open long, 2=close short, 3=open short, 4=close long
    type: number; // 1=limit, 2=post-only, 3=IOC, 4=FOK, 5=market
    openType: number; // 1=isolated, 2=cross
    leverage?: number;
    externalOid?: string;
    stopLossPrice?: number;
    takeProfitPrice?: number;
  }): Promise<any> {
    const response = await this.httpClient.post("/private/order/submit", params);
    return response.data;
  }

  /**
   * Отменить ордер
   */
  async cancelOrder(orderIds: string[]): Promise<any> {
    const response = await this.httpClient.post("/private/order/cancel", orderIds);
    return response.data;
  }

  /**
   * Отменить все ордера
   */
  async cancelAllOrders(params?: { symbol?: string }): Promise<any> {
    const response = await this.httpClient.post("/private/order/cancel_all", params || {});
    return response.data;
  }

  /**
   * Получить тикер
   */
  async getTicker(symbol: string): Promise<any> {
    const response = await this.httpClient.get("/contract/ticker", { params: { symbol } });
    return response.data;
  }

  /**
   * Получить детали контракта
   */
  async getContractDetail(symbol?: string): Promise<any> {
    const params = symbol ? { symbol } : {};
    const response = await this.httpClient.get("/contract/detail", { params });
    return response.data;
  }

  /**
   * Получить стакан
   */
  async getContractDepth(symbol: string, limit?: number): Promise<any> {
    const params: any = { symbol };
    if (limit) params.limit = limit;
    const response = await this.httpClient.get("/contract/depth/" + symbol);
    return response.data;
  }

  /**
   * Изменить плечо
   */
  async changeLeverage(params: {
    symbol: string;
    leverage: number;
    openType: number;
    positionType?: number;
  }): Promise<any> {
    const response = await this.httpClient.post("/private/position/change_leverage", params);
    return response.data;
  }

  /**
   * История позиций
   */
  async getPositionHistory(params: {
    symbol?: string;
    type?: number;
    page_num?: number;
    page_size?: number;
  }): Promise<any> {
    const response = await this.httpClient.get("/private/position/list/history_positions", { params });
    return response.data;
  }
}
