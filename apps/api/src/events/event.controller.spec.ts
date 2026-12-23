import 'reflect-metadata';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { EventsController } from './event.controller';

describe('EventsController Contract & Swagger Routes (B2-09 & B2-10)', () => {
  it('đăng ký đầy đủ 8 route UC-15 / UC-25 / UC-26 và đặt các route tĩnh trước :id', () => {
    const controllerPath = Reflect.getMetadata(PATH_METADATA, EventsController);
    expect(controllerPath).toBe('events');

    const proto = EventsController.prototype;
    const methods = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor');
    const routes = methods.map((name) => ({
      name,
      path: Reflect.getMetadata(PATH_METADATA, proto[name as keyof EventsController]),
      method: Reflect.getMetadata(METHOD_METADATA, proto[name as keyof EventsController]),
    }));

    expect(routes).toEqual(
      expect.arrayContaining([
        { name: 'listEvents', path: '/', method: RequestMethod.GET },
        { name: 'listUpcomingEvents', path: 'upcoming', method: RequestMethod.GET },
        { name: 'convertCalendar', path: 'calendar/convert', method: RequestMethod.GET },
        { name: 'syncMemorialEvents', path: 'memorials/sync', method: RequestMethod.POST },
        { name: 'createEvent', path: '/', method: RequestMethod.POST },
        { name: 'getEventById', path: ':id', method: RequestMethod.GET },
        { name: 'updateEvent', path: ':id', method: RequestMethod.PATCH },
        { name: 'cancelEvent', path: ':id/cancel', method: RequestMethod.POST },
      ]),
    );

    const upcomingIdx = routes.findIndex((r) => r.path === 'upcoming');
    const convertIdx = routes.findIndex((r) => r.path === 'calendar/convert');
    const syncIdx = routes.findIndex((r) => r.path === 'memorials/sync');
    const byIdIdx = routes.findIndex((r) => r.path === ':id');

    expect(upcomingIdx).toBeLessThan(byIdIdx);
    expect(convertIdx).toBeLessThan(byIdIdx);
    expect(syncIdx).toBeLessThan(byIdIdx);
  });
});
