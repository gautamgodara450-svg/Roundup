import { appConfig } from '../config/environment';
import { AppState, DeviceEventEmitter, Platform } from 'react-native';
import { createAppwriteId, getAppwriteSessionSecret, invalidateAppwriteTableReadCache } from './appwrite';
import type { AppwriteProfileRow } from './appwriteSocial';
import { normalizeAppwriteRow } from '../utils/appwriteRow';

type RealtimeEnvelope<T> = {
  type?: string;
  data?: {
    channels?: string[];
    events?: string[];
    payload?: T;
    subscriptions?: string[];
    code?: number;
    message?: string;
    user?: object;
  };
};

const DATABASE_ID = appConfig.appwriteDatabaseId;
const PROFILES_TABLE_ID = 'profiles';
type TableListener = (payload: any, events?: string[]) => void;
const tableSubscriptionHubs = new Map<string, {
  listeners: Set<TableListener>;
  unsubscribe: () => void;
}>();
const activeRealtimeDisconnectors = new Set<() => void>();
type RealtimeSubscription = {
  channels: string[];
  queries: string[];
  tableIds: string[];
  onUpdate: TableListener;
};
const realtimeSubscriptions = new Map<string, RealtimeSubscription>();
let realtimeSocket: WebSocket | undefined;
let realtimeConnected = false;
let realtimeConnecting = false;
let realtimeActive = AppState.currentState === 'active';
let realtimeGeneration = 0;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let responseDeadline: ReturnType<typeof setTimeout> | undefined;
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | undefined;

export function disconnectAllAppwriteRealtime() {
  [...activeRealtimeDisconnectors].forEach(disconnect => disconnect());
  activeRealtimeDisconnectors.clear();
  tableSubscriptionHubs.clear();
}

function tableChannel(tableId: string, rowId?: string) {
  const base = `tablesdb.${DATABASE_ID}.tables.${tableId}.rows`;
  return rowId ? `${base}.${rowId}` : base;
}

export function buildRealtimeSubscribeRequest(
  subscriptionId: string,
  channels: string[],
  queries: string[] = [],
) {
  return {
    type: 'subscribe' as const,
    data: [{ subscriptionId, channels, queries }],
  };
}

function stopRealtimeConnection() {
  realtimeGeneration += 1;
  realtimeConnecting = false;
  realtimeConnected = false;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (responseDeadline) clearTimeout(responseDeadline);
  reconnectTimer = undefined;
  heartbeatTimer = undefined;
  responseDeadline = undefined;
  const socket = realtimeSocket;
  realtimeSocket = undefined;
  socket?.close();
}

function scheduleRealtimeReconnect() {
  if (!realtimeActive || !realtimeSubscriptions.size || reconnectTimer) return;
  const delay = Math.min(1_000 * (2 ** reconnectAttempt), 30_000);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    startRealtimeConnection();
  }, delay);
}

function sendRealtimeSubscription(id: string, subscription: RealtimeSubscription) {
  if (!realtimeConnected || realtimeSocket?.readyState !== WebSocket.OPEN) return;
  realtimeSocket.send(JSON.stringify(buildRealtimeSubscribeRequest(id, subscription.channels, subscription.queries)));
}

function matchesFallbackQueries(queries: string[], payload: Record<string, unknown>) {
  type Query = { method?: string; attribute?: string; values?: unknown[] };
  const matches = (parsed: Query): boolean => {
    if (parsed.method === 'or' && Array.isArray(parsed.values)) {
      return parsed.values.some(value => matches(value as Query));
    }
    if (parsed.method === 'and' && Array.isArray(parsed.values)) {
      return parsed.values.every(value => matches(value as Query));
    }
    if (parsed.method !== 'equal' || !parsed.attribute || !Array.isArray(parsed.values)) return true;
    return parsed.values.includes(payload[parsed.attribute]);
  };
  return queries.every(query => {
    try { return matches(JSON.parse(query) as Query); } catch { return true; }
  });
}

function startRealtimeConnection() {
  if (!realtimeActive || !realtimeSubscriptions.size || realtimeSocket || realtimeConnecting) return;
  realtimeConnecting = true;
  const generation = ++realtimeGeneration;
  const connect = () => {
    if (generation !== realtimeGeneration || !realtimeActive || !realtimeSubscriptions.size) return;
    realtimeConnecting = false;
    const endpoint = appConfig.appwriteEndpoint.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
    const baseUrl = `${endpoint}/realtime?project=${encodeURIComponent(appConfig.appwriteProjectId)}`;
    let socket: WebSocket;
    try {
      // RN forwards the authenticated REST cookie to WebSocket handshakes.
      // Adding a JWT as well makes Appwrite reject the entire connection (403).
      // Explicit-secret sessions use the authentication frame below instead.
      socket = new WebSocket(baseUrl, undefined, {
        headers: { Origin: `appwrite-${Platform.OS}://com.roundup.app` },
      } as any);
      realtimeSocket = socket;
      // A socket can remain CONNECTING/OPEN through a network black hole
      // without ever reporting onclose. Do not leave its subscribers stuck.
      responseDeadline = setTimeout(() => { if (realtimeSocket === socket) socket.close(); }, 15_000);
    } catch {
      scheduleRealtimeReconnect();
      return;
    }
    socket.onmessage = event => {
      if (realtimeSocket !== socket || !realtimeActive || typeof event.data !== 'string') return;
      if (responseDeadline) clearTimeout(responseDeadline);
      responseDeadline = undefined;
      let message: RealtimeEnvelope<Record<string, unknown>>;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === 'connected') {
        if (__DEV__) console.info('[Realtime connected]', { authenticated: Boolean(message.data?.user), subscriptions: realtimeSubscriptions.size });
        realtimeConnected = true;
        reconnectAttempt = 0;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => {
          if (realtimeSocket !== socket || socket.readyState !== WebSocket.OPEN) return;
          try {
            socket.send(JSON.stringify({ type: 'ping' }));
            responseDeadline = setTimeout(() => { if (realtimeSocket === socket) socket.close(); }, 10_000);
          } catch { socket.close(); }
        }, 20_000);
        try {
          const session = getAppwriteSessionSecret();
          if (session && !message.data?.user) socket.send(JSON.stringify({ type: 'authentication', data: { session } }));
          realtimeSubscriptions.forEach((subscription, id) => sendRealtimeSubscription(id, subscription));
          // Catch up HTTP snapshots after subscriptions are restored; updates
          // published while the socket was disconnected are not replayed.
          DeviceEventEmitter.emit('roundup:realtime-connected');
        } catch { socket.close(); }
        return;
      }
      // Appwrite can reject one subscription without closing the connection.
      // Keep the other subscriptions alive; an actual socket close will reconnect.
      if (message.type === 'error') {
        if (__DEV__) console.warn('[Realtime subscription rejected]', { code: message.data?.code, message: message.data?.message });
        return;
      }
      const payload = normalizeAppwriteRow(message.data?.payload);
      if (message.type !== 'event' || !payload?.$id) return;
      const subscriptionIds = message.data?.subscriptions;
      const eventChannels = message.data?.channels ?? [];
      const matched = subscriptionIds?.length
        ? [...new Set(subscriptionIds)].flatMap(id => {
          const subscription = realtimeSubscriptions.get(id);
          return subscription ? [subscription] : [];
        })
        : [...realtimeSubscriptions.values()].filter(subscription =>
          subscription.channels.some(channel => eventChannels.includes(channel)) &&
          matchesFallbackQueries(subscription.queries, payload));
      const tableIds = new Set(matched.flatMap(subscription => subscription.tableIds));
      tableIds.forEach(tableId => invalidateAppwriteTableReadCache(tableId));
      matched.forEach(subscription => {
        try { subscription.onUpdate(payload, message.data?.events); } catch { /* Keep other listeners alive. */ }
      });
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (realtimeSocket !== socket) return;
      realtimeSocket = undefined;
      realtimeConnected = false;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (responseDeadline) clearTimeout(responseDeadline);
      heartbeatTimer = undefined;
      responseDeadline = undefined;
      scheduleRealtimeReconnect();
    };
  };
  connect();
}

/** All active subscriptions share one permission-aware Appwrite connection. */
export function subscribeToAppwriteChannels<T extends { $id?: string }>(
  channels: string[],
  onUpdate: (payload: T, events?: string[]) => void,
  queries: string[] = [],
): () => void {
  const uniqueChannels = [...new Set(channels.filter(Boolean))];
  if (!uniqueChannels.length) return () => undefined;
  const subscriptionId = createAppwriteId('rt');
  const subscription: RealtimeSubscription = {
    channels: uniqueChannels,
    queries,
    tableIds: [...new Set(uniqueChannels.flatMap(channel => {
      const tableId = channel.match(/\.tables\.([^.]+)\.rows/)?.[1];
      return tableId ? [tableId] : [];
    }))],
    onUpdate: onUpdate as TableListener,
  };
  realtimeSubscriptions.set(subscriptionId, subscription);
  if (!appStateSubscription) {
    realtimeActive = AppState.currentState === 'active';
    appStateSubscription = AppState.addEventListener('change', state => {
      const nextActive = state === 'active';
      if (nextActive === realtimeActive) return;
      realtimeActive = nextActive;
      if (!nextActive) stopRealtimeConnection();
      else { reconnectAttempt = 0; startRealtimeConnection(); }
    });
  }
  try { sendRealtimeSubscription(subscriptionId, subscription); } catch { realtimeSocket?.close(); }
  startRealtimeConnection();
  let active = true;
  const disconnect = () => {
    if (!active) return;
    active = false;
    realtimeSubscriptions.delete(subscriptionId);
    activeRealtimeDisconnectors.delete(disconnect);
    if (!realtimeSubscriptions.size) {
      stopRealtimeConnection();
      appStateSubscription?.remove();
      appStateSubscription = undefined;
      return;
    }
    if (realtimeConnected && realtimeSocket?.readyState === WebSocket.OPEN) {
      try {
        realtimeSocket.send(JSON.stringify({ type: 'unsubscribe', data: [{ subscriptionId }] }));
      } catch { realtimeSocket.close(); }
    }
  };
  activeRealtimeDisconnectors.add(disconnect);
  return disconnect;
}

/** Realtime equivalent of an Appwrite Query.equal filter. */
export function realtimeEqual(attribute: string, values: string[]) {
  return JSON.stringify({ attribute, method: 'equal', values });
}

/** Combine Appwrite query objects without filtering events after download. */
export function realtimeOr(queries: string[]) {
  return JSON.stringify({ method: 'or', values: queries.map(query => JSON.parse(query)) });
}

/** Subscribes to a table while filtering events server-side. */
export function subscribeToTableRowsMatching<T extends { $id?: string }>(
  tableId: string,
  queries: string[],
  onUpdate: (payload: T, events?: string[]) => void,
) {
  return subscribeToAppwriteChannels([tableChannel(tableId)], onUpdate, queries);
}

export function subscribeToProfileRows(
  userIds: string[],
  onUpdate: (profile: AppwriteProfileRow) => void,
) {
  return subscribeToAppwriteChannels(
    userIds.filter(Boolean).map(userId => tableChannel(PROFILES_TABLE_ID, userId)),
    onUpdate,
  );
}

/** A table subscription is permission-filtered by Appwrite for each client. */
export function subscribeToTableRows<T extends { $id?: string }>(
  tableId: string,
  onUpdate: (payload: T, events?: string[]) => void,
) {
  let hub = tableSubscriptionHubs.get(tableId);
  if (!hub) {
    const listeners = new Set<TableListener>();
    hub = { listeners, unsubscribe: () => undefined };
    tableSubscriptionHubs.set(tableId, hub);
    hub.unsubscribe = subscribeToAppwriteChannels([tableChannel(tableId)], (payload, events) => {
      [...listeners].forEach(listener => {
        try {
          listener(payload, events);
        } catch {
          // One screen listener must not prevent the remaining subscribers
          // from receiving the same realtime event.
        }
      });
    });
  }
  const listener = onUpdate as TableListener;
  hub.listeners.add(listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const currentHub = tableSubscriptionHubs.get(tableId);
    if (!currentHub) return;
    currentHub.listeners.delete(listener);
    if (!currentHub.listeners.size) {
      currentHub.unsubscribe();
      tableSubscriptionHubs.delete(tableId);
    }
  };
}

/**
 * Subscribes to a bounded set of visible rows. Feed-style screens should use
 * this instead of listening to an entire high-traffic table.
 */
export function subscribeToTableRowIds<T extends { $id?: string }>(
  tableId: string,
  rowIds: string[],
  onUpdate: (payload: T, events?: string[]) => void,
) {
  return subscribeToAppwriteChannels(
    [...new Set(rowIds.filter(Boolean))].map(rowId => tableChannel(tableId, rowId)),
    onUpdate,
  );
}
