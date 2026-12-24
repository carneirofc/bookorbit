import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { isSecureProtocol } from './bootstrap.utils';

/** Browser features no BookOrbit page uses. Fullscreen, wake lock and clipboard are used, so they stay out. */
export const PERMISSIONS_POLICY = ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'serial', 'bluetooth', 'midi', 'display-capture']
  .map((feature) => `${feature}=()`)
  .join(', ');

/** Browsers ignore the opener policy on plain HTTP and log a warning for it, so only HTTPS gets it. */
export function applyBrowserPolicyHeaders(request: Pick<FastifyRequest, 'protocol'>, reply: Pick<FastifyReply, 'header'>): void {
  reply.header('Permissions-Policy', PERMISSIONS_POLICY);
  if (isSecureProtocol(request.protocol)) reply.header('Cross-Origin-Opener-Policy', 'same-origin');
}

export function registerBrowserPolicyHeaders(fastify: FastifyInstance): void {
  fastify.addHook('onSend', (request, reply, payload, done) => {
    applyBrowserPolicyHeaders(request, reply);
    done(null, payload);
  });
}
