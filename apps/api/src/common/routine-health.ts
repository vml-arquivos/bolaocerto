import { Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';

const periods = { reservas: 1, conciliacao: 3 };
type Routine = keyof typeof periods;
const startup = Date.now();
const logger = new Logger('MonitorRotinas');

export async function recordRun(db: PrismaService, routine: Routine, state: 'normal'|'falha'|'parcial'|'desativada', erros = 0) {
  const key = 'monitor.' + routine;
  const valor = JSON.stringify({ state, erros });
  try {
    const keys = state === 'normal' ? [key, key + '.ok'] : [key];
    await db.$transaction(keys.map(chave => db.configuracaoSistema.upsert({
      where: { chave }, create: { chave, valor }, update: { valor, atualizadoEm: new Date() },
    })));
  } catch {
    logger.warn('Não foi possível registrar execução de ' + routine);
  }
}

export async function routineHealth(db: PrismaService, now: Date) {
  const routines = Object.keys(periods) as Routine[];
  const rows = await Promise.resolve().then(() => db.configuracaoSistema.findMany({
    where: { chave: { in: routines.flatMap(r => ['monitor.'+r, 'monitor.'+r+'.ok']) } },
    select: { chave: true, valor: true, atualizadoEm: true },
  })).catch(() => null);
  return routines.map(id => {
    const key = 'monitor.' + id;
    const row = rows?.find(x => x.chave === key);
    const ultimoSucesso = rows?.find(x => x.chave === key+'.ok')?.atualizadoEm ?? null;
    const ultimaExecucao = row?.atualizadoEm ?? null;
    const intervaloMin = periods[id];
    const late = now.getTime() - (ultimaExecucao?.getTime() ?? startup) > intervaloMin * 120000 + 30000;
    let estado = 'indisponivel', erros = 0;
    if (rows && !row) estado = late ? 'atrasada' : 'aguardando';
    if (row) {
      try {
        const info = JSON.parse(row.valor);
        if (['normal','parcial','falha','desativada'].includes(info.state) && Number.isSafeInteger(info.erros) && info.erros >= 0) {
          estado = late ? 'atrasada' : info.state;
          erros = info.erros;
        }
      } catch { /* Registro inválido não deve interromper o painel. */ }
    }
    return { id, intervaloMin, estado, erros, ultimaExecucao, ultimoSucesso };
  });
}
