import { api } from './api';

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const callsApi = {
  getIceServers() {
    return api<{ iceServers: IceServerConfig[]; ringTimeoutMs: number }>('/calls/ice-servers');
  },
};
