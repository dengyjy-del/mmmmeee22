// src/lib/mexc-sdk/errors.ts

export class MexcFuturesError extends Error {
  public readonly code?: string | number;
  public readonly statusCode?: number;
  public readonly originalError?: any;
  public readonly timestamp: Date;

  constructor(
    message: string,
    code?: string | number,
    statusCode?: number,
    originalError?: any
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.originalError = originalError;
    this.timestamp = new Date();
    Object.setPrototypeOf(this, new.target.prototype);
  }

  getUserFriendlyMessage(): string {
    return this.message;
  }
}

export class MexcAuthenticationError extends MexcFuturesError {
  constructor(message?: string, originalError?: any) {
    super(message || "Authentication failed", "AUTH_ERROR", 401, originalError);
  }
}

export class MexcApiError extends MexcFuturesError {
  public readonly endpoint?: string;
  public readonly method?: string;

  constructor(
    message: string,
    code: string | number,
    statusCode: number,
    endpoint?: string,
    method?: string,
    originalError?: any
  ) {
    super(message, code, statusCode, originalError);
    this.endpoint = endpoint;
    this.method = method;
  }
}

export class MexcNetworkError extends MexcFuturesError {
  constructor(message: string, originalError?: any) {
    super(message, "NETWORK_ERROR", undefined, originalError);
  }
}

export class MexcValidationError extends MexcFuturesError {
  constructor(message: string) {
    super(message, "VALIDATION_ERROR");
  }
}

export class MexcSignatureError extends MexcFuturesError {
  constructor(message?: string, originalError?: any) {
    super(message || "Signature verification failed", "SIGNATURE_ERROR", 602, originalError);
  }
}

export class MexcRateLimitError extends MexcFuturesError {
  constructor(message: string, originalError?: any) {
    super(message, "RATE_LIMIT", 429, originalError);
  }
}
