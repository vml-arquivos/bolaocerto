import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth.utils';
import { AuditService } from './audit.service';

// Complemento técnico aos eventos de negócio. Não captura corpo, URL real ou cabeçalhos.
@Injectable()
export class ActionLogInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: AuthUser }>();
    const actor = req.user;
    const route = req.route?.path;
    if (actor && typeof route === 'string' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const res = http.getResponse<Response>();
      const start = Date.now();
      const target = Object.values(req.params ?? {}).find(
        (x) => typeof x === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x),
      );
      res.once('finish', () => {
        void this.audit
          .record(this.audit.client, {
            entidade: 'requisicao',
            entidadeId: typeof target === 'string' ? target : actor.id,
            atorId: actor.id,
            evento: 'api.' + req.method.toLowerCase() + (res.statusCode >= 400 ? '.erro' : '.concluida'),
            payloadDepois: {
              rota: route,
              metodo: req.method,
              codigoHttp: res.statusCode,
              duracaoMs: Date.now() - start,
              referencia: target ? 'recurso' : 'ator',
            },
          })
          .catch(() => Logger.warn('Não foi possível registrar a operação HTTP.', 'ActionLog'));
      });
    }
    return next.handle();
  }
}
