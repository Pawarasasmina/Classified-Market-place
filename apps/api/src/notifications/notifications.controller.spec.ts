import { NotificationsController } from './notifications.controller';

describe('NotificationsController', () => {
  let service: {
    preferences: jest.Mock;
    findMine: jest.Mock;
    getUnreadCount: jest.Mock;
    markAllRead: jest.Mock;
    markRead: jest.Mock;
    remove: jest.Mock;
  };
  let controller: NotificationsController;

  beforeEach(() => {
    service = {
      preferences: jest.fn(),
      findMine: jest.fn(),
      getUnreadCount: jest.fn(),
      markAllRead: jest.fn(),
      markRead: jest.fn(),
      remove: jest.fn(),
    };
    controller = new NotificationsController(service as never);
  });

  it('reads and updates preferences for the signed-in recipient', async () => {
    const user = { id: 'user-1' };
    const settings = {
      priceDrops: true,
      expiry: false,
      whatsappLeads: false,
      whatsappOffers: false,
    };
    await controller.preferences(user);
    await controller.updatePreferences(user, settings);
    expect(service.preferences).toHaveBeenNthCalledWith(1, user.id);
    expect(service.preferences).toHaveBeenNthCalledWith(2, user.id, settings);
  });

  it('lists notifications for the current user only', async () => {
    const query = { unread: true };

    await controller.findMine({ id: 'user-1' }, query);

    expect(service.findMine).toHaveBeenCalledWith('user-1', query);
  });

  it('reads unread count for the current user only', async () => {
    await controller.getUnreadCount({ id: 'user-1' });

    expect(service.getUnreadCount).toHaveBeenCalledWith('user-1');
  });

  it('marks a current user notification as read', async () => {
    await controller.markRead({ id: 'user-1' }, 'notification-1', {
      read: true,
    });

    expect(service.markRead).toHaveBeenCalledWith('user-1', 'notification-1', {
      read: true,
    });
  });

  it('marks all current user notifications as read', async () => {
    await controller.markAllRead({ id: 'user-1' });

    expect(service.markAllRead).toHaveBeenCalledWith('user-1');
  });

  it('deletes a current user notification', async () => {
    await controller.remove({ id: 'user-1' }, 'notification-1');

    expect(service.remove).toHaveBeenCalledWith('user-1', 'notification-1');
  });
});
