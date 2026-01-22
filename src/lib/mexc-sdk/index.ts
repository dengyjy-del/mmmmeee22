// src/lib/mexc-sdk/index.ts
export { MexcFuturesSDK as MexcFuturesClient } from "./client";
export type { MexcFuturesSDKConfig as MexcFuturesClientConfig } from "./client";
export {
  MexcFuturesError,
  MexcAuthenticationError,
  MexcApiError,
  MexcNetworkError,
  MexcValidationError,
  MexcSignatureError,
  MexcRateLimitError,
} from "./errors";
