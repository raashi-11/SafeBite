import { Notification, User } from '../models/index.js';
import { ActivityLog } from '../models/index.js';

let io = null;
export const setIO = (x) => { io = x; };
export const userRoom = (id) => `user:${id}`;

export async function notify(userId, title, message, link = '') {
  if (!userId) return null;
  try {
    const n = await Notification.create({ user: userId, title, message, link });
    if (io) {
      const u = await User.findById(userId).select('active tokenVersion');
      for (const socket of await io.in(userRoom(userId)).fetchSockets()) {
        if (Date.now() >= socket.data.expiresAt || !u?.active || (socket.data.version || 0) !== (u.tokenVersion || 0)) socket.disconnect(true);
        else socket.emit('notification', n);
      }
    }
    return n;
  } catch (e) { console.error('notify failed:', e.message); return null; }
}
export async function notifyRestaurant(restaurantId, title, message, link = '') {
  if (!restaurantId) return;
  const users = await User.find({ role: 'restaurant', restaurant: restaurantId, active: true }).select('_id');
  await Promise.all(users.map((u) => notify(u._id, title, message, link)));
}
export async function logActivity(actor, action, entity, entityId, details = '') {
  try { await ActivityLog.create({ actor: actor?._id || actor, action, entity, entityId: String(entityId ?? ''), details }); }
  catch (e) { console.error('activity log failed:', e.message); }
}
