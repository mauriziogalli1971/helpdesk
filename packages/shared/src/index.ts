export interface HealthResponse {
  status: 'ok';
  uptime: number;
  timestamp: string;
}

export const API_PREFIX = '/api';
