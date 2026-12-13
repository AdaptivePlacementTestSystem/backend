import { ConfigService } from '@nestjs/config';
import { CEFRLevel, ItemStatus } from '@apt/shared-types';
import { CatEngineService } from '../src/modules/cat-engine/application/services/cat-engine.service';
import { CheckStoppingCriterionUseCase } from '../src/modules/cat-engine/application/use-cases/check-stopping-criterion.use-case';
import {
  ComputeEapUseCase,
  ItemResponseInput,
} from '../src/modules/cat-engine/application/use-cases/compute-eap.use-case';
import { PickNextSkillUseCase } from '../src/modules/cat-engine/application/use-cases/pick-next-skill.use-case';
import { SelectNextItemUseCase } from '../src/modules/cat-engine/application/use-cases/select-next-item.use-case';
import { configuration } from '../src/config/configuration';
import { ItemEntity } from '../src/modules/item-bank/domain/entities/item.entity';
import { Skill } from '../src/modules/item-bank/domain/enums/skill.enum';

/**
 * Node 24 ships a native `.env` loader (no third-party dependency needed).
 * A missing `.env` file is expected in CI and is therefore ignored.
 */
function loadEnvironmentFile(): void {
  try {
    process.loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

loadEnvironmentFile();

/**
 * R-09: deterministic CAT simulation against the production use cases.
 *
 *   npm run simulate:cat -- --seed=20261211 --students=200 --bank=250
 *
 * The same seed always produces the same bank, examinees, responses and
 * therefore the same summary/JSON output.
 */

const FUTURE_EXPIRES_AT = new Date('2099-01-01T00:00:00.000Z');
const CEFR_ORDER: CEFRLevel[] = [
  CEFRLevel.PRE_A1,
  CEFRLevel.A1,
  CEFRLevel.A2,
  CEFRLevel.B1,
  CEFRLevel.B2,
  CEFRLevel.C1_PLUS,
];

interface SimulationOptions {
  seed: number;
  students: number;
  bank: number;
}

interface SessionResult {
  thetaTrue: number;
  thetaEst: number;
  itemCount: number;
  reason?: string;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function parseInteger(
  raw: string | undefined,
  fallback: number,
  flag: string,
): number {
  if (raw === undefined) return fallback;
  // `--seed=` or a trailing `--seed` must fail instead of silently becoming 0.
  if (raw.trim() === '') {
    throw new Error(
      `${flag} requires an integer value, received an empty value`,
    );
  }
  const value = Number(raw);
  if (!Number.isInteger(value)) {
    throw new Error(`${flag} must be an integer, received "${raw}"`);
  }
  return value;
}

const KNOWN_FLAGS = ['seed', 'students', 'bank'] as const;

/**
 * Accepts both `--flag=value` and `--flag value` forms and rejects anything
 * else that starts with `--` so a typo cannot silently fall back to a default.
 */
function parseFlags(argv: string[]): Map<string, string> {
  const flags = new Map<string, string>();

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;

    const body = arg.slice(2);
    const separator = body.indexOf('=');
    const key = separator === -1 ? body : body.slice(0, separator);
    if (!(KNOWN_FLAGS as readonly string[]).includes(key)) {
      throw new Error(
        `Unknown flag "--${key}". Supported flags: ${KNOWN_FLAGS.map((name) => `--${name}`).join(', ')}`,
      );
    }

    if (separator !== -1) {
      flags.set(key, body.slice(separator + 1));
      continue;
    }

    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(key, next);
      index++;
    } else {
      flags.set(key, '');
    }
  }

  return flags;
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  flag: string,
): number {
  const value = parseInteger(raw, fallback, flag);
  if (value <= 0) {
    throw new Error(`${flag} must be a positive integer, received "${raw}"`);
  }
  return value;
}

function parseOptions(argv: string[]): SimulationOptions {
  const flags = parseFlags(argv);
  return {
    seed: parseInteger(flags.get('seed'), 20261211, '--seed'),
    students: parsePositiveInt(flags.get('students'), 200, '--students'),
    bank: parsePositiveInt(flags.get('bank'), 250, '--bank'),
  };
}

function mapThetaToCefr(theta: number): CEFRLevel {
  if (theta < -2.0) return CEFRLevel.PRE_A1;
  if (theta < -1.0) return CEFRLevel.A1;
  if (theta < 0.0) return CEFRLevel.A2;
  if (theta < 1.0) return CEFRLevel.B1;
  if (theta < 2.0) return CEFRLevel.B2;
  return CEFRLevel.C1_PLUS;
}

function cefrDistance(left: CEFRLevel, right: CEFRLevel): number {
  return Math.abs(CEFR_ORDER.indexOf(left) - CEFR_ORDER.indexOf(right));
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function buildBank(size: number): ItemEntity[] {
  return Array.from({ length: size }, (_, index) => {
    const irtB = size === 1 ? 0 : -4 + (8 * index) / (size - 1);
    const skill = index % 2 === 0 ? Skill.VOCABULARY : Skill.GRAMMAR;
    return new ItemEntity(
      `sim-item-${index}`,
      `Simulated item ${index}`,
      { A: 'A', B: 'B', C: 'C', D: 'D' },
      'A',
      skill,
      CEFRLevel.A2,
      round(irtB, 4),
      1.0,
      0.25,
      ItemStatus.FINAL_APPROVED,
    );
  });
}

interface EngineSettings {
  thetaInit: number;
  maxItems: number;
  topNItems: number;
  itemBMin: number;
  itemBMax: number;
}

function simulateSession(
  thetaTrue: number,
  bank: ItemEntity[],
  settings: EngineSettings,
  catEngine: CatEngineService,
  rng: () => number,
): SessionResult {
  const { thetaInit, topNItems, itemBMin, itemBMax } = settings;

  let theta = thetaInit;
  let standardError = 1.0;
  let lastSkill: Skill | null = null;
  const seHistory: number[] = [];
  const askedIds = new Set<string>();
  const responses: ItemResponseInput[] = [];
  let reason: string | undefined;

  while (true) {
    const skill = catEngine.pickNextSkill(lastSkill, rng);
    let candidates = rankCandidates(
      bank,
      skill,
      askedIds,
      theta,
      topNItems,
      itemBMin,
      itemBMax,
    );
    if (candidates.length === 0) {
      const alternate =
        skill === Skill.VOCABULARY ? Skill.GRAMMAR : Skill.VOCABULARY;
      candidates = rankCandidates(
        bank,
        alternate,
        askedIds,
        theta,
        topNItems,
        itemBMin,
        itemBMax,
      );
      if (candidates.length === 0) {
        // Production reports every boundary/bank condition as ITEM_BANK_BOUNDARY.
        reason = 'ITEM_BANK_BOUNDARY';
        break;
      }
    }

    const item = catEngine.selectNextItem(candidates, rng);
    if (!item) {
      reason = 'ITEM_BANK_BOUNDARY';
      break;
    }

    askedIds.add(item.id);
    lastSkill = item.skill;
    const probability = 1 / (1 + Math.exp(-(thetaTrue - item.irtB)));
    responses.push({ irtB: item.irtB, isCorrect: rng() < probability });

    const estimate = catEngine.computeEAP(responses);
    theta = estimate.theta;
    standardError = estimate.standardError;
    seHistory.push(standardError);

    const stopping = catEngine.checkStoppingCriterion({
      itemCount: responses.length,
      standardError,
      currentTheta: theta,
      expiresAt: FUTURE_EXPIRES_AT,
      seHistory,
    });
    if (stopping.shouldStop) {
      reason = stopping.reason;
      break;
    }
  }

  return {
    thetaTrue,
    thetaEst: theta,
    itemCount: responses.length,
    reason,
  };
}

function rankCandidates(
  bank: ItemEntity[],
  skill: Skill,
  askedIds: Set<string>,
  theta: number,
  topNItems: number,
  itemBMin: number,
  itemBMax: number,
): ItemEntity[] {
  return bank
    .filter(
      (item) =>
        item.status === ItemStatus.FINAL_APPROVED &&
        item.skill === skill &&
        !askedIds.has(item.id) &&
        item.irtB >= itemBMin &&
        item.irtB <= itemBMax,
    )
    .sort(
      (left, right) =>
        Math.abs(left.irtB - theta) - Math.abs(right.irtB - theta),
    )
    .slice(0, topNItems);
}

function main(): void {
  const options = parseOptions(process.argv.slice(2));
  const config = new ConfigService(configuration());
  const seThreshold = config.get<number>('cat.seThreshold') ?? 0.45;
  const maxItems = config.get<number>('cat.maxItems') ?? 25;
  const topNItems = config.get<number>('cat.topNItems') ?? 5;
  const itemBMin = config.get<number>('cat.itemBMin') ?? -4.0;
  const itemBMax = config.get<number>('cat.itemBMax') ?? 4.0;

  const catEngine = new CatEngineService(
    new PickNextSkillUseCase(),
    new SelectNextItemUseCase(),
    new ComputeEapUseCase(config),
    new CheckStoppingCriterionUseCase(config),
  );

  const bank = buildBank(options.bank);
  const rng = mulberry32(options.seed);
  const settings: EngineSettings = {
    thetaInit: config.get<number>('cat.thetaInit') ?? -0.5,
    maxItems,
    topNItems,
    itemBMin,
    itemBMax,
  };
  const sessions: SessionResult[] = [];

  for (let student = 0; student < options.students; student++) {
    const thetaTrue = Math.max(-3.5, Math.min(3.5, gaussian(rng)));
    sessions.push(simulateSession(thetaTrue, bank, settings, catEngine, rng));
  }

  const itemCounts = sessions.map((session) => session.itemCount);
  const avgItems =
    itemCounts.reduce((sum, value) => sum + value, 0) / sessions.length;
  const maxItemsObserved = Math.max(...itemCounts);
  // Stopping-reason buckets: exactly one applies per session, so
  // pctSeThreshold + pctOutlierEarlyStop + pctMaxItems === 100.
  const pctMaxItems =
    (100 *
      sessions.filter((session) => session.reason === 'MAX_ITEMS_REACHED')
        .length) /
    sessions.length;
  const pctSeThreshold =
    (100 *
      sessions.filter((session) => session.reason === 'SE_THRESHOLD').length) /
    sessions.length;
  // Production reports both the outlier early stop and bank exhaustion as
  // ITEM_BANK_BOUNDARY, so this bucket follows the same contract.
  const pctOutlierEarlyStop =
    (100 *
      sessions.filter((session) => session.reason === 'ITEM_BANK_BOUNDARY')
        .length) /
    sessions.length;
  const rmse = Math.sqrt(
    sessions.reduce(
      (sum, session) => sum + (session.thetaEst - session.thetaTrue) ** 2,
      0,
    ) / sessions.length,
  );
  const exactCefr = sessions.filter(
    (session) =>
      mapThetaToCefr(session.thetaEst) === mapThetaToCefr(session.thetaTrue),
  ).length;
  const withinOneCefr = sessions.filter(
    (session) =>
      cefrDistance(
        mapThetaToCefr(session.thetaEst),
        mapThetaToCefr(session.thetaTrue),
      ) <= 1,
  ).length;

  const metrics = {
    seed: options.seed,
    students: options.students,
    bankSize: options.bank,
    seThreshold,
    maxItems,
    topNItems,
    itemBMin,
    itemBMax,
    avgItems: round(avgItems, 2),
    maxItemsObserved,
    pctMaxItems: round(pctMaxItems, 2),
    pctSeThreshold: round(pctSeThreshold, 2),
    pctOutlierEarlyStop: round(pctOutlierEarlyStop, 2),
    rmse: round(rmse, 4),
    cefrExactPct: round((100 * exactCefr) / sessions.length, 2),
    cefrWithin1Pct: round((100 * withinOneCefr) / sessions.length, 2),
  };

  console.log(
    `CAT simulation — seed=${metrics.seed} students=${metrics.students} bank=${metrics.bankSize} seThreshold=${metrics.seThreshold} maxItems=${metrics.maxItems} topNItems=${metrics.topNItems} itemB=[${metrics.itemBMin}, ${metrics.itemBMax}]`,
  );
  console.log(
    `avgItems=${metrics.avgItems} maxItemsObserved=${metrics.maxItemsObserved} pctMaxItems=${metrics.pctMaxItems}% pctSeThreshold=${metrics.pctSeThreshold}% pctOutlierEarlyStop=${metrics.pctOutlierEarlyStop}%`,
  );
  console.log(
    `rmse=${metrics.rmse} cefrExact=${metrics.cefrExactPct}% cefrWithin1=${metrics.cefrWithin1Pct}%`,
  );
  console.log(JSON.stringify(metrics, null, 2));

  if (metrics.avgItems > 20) {
    console.error(
      `Acceptance failed: avgItems=${metrics.avgItems} must be <= 20`,
    );
    process.exitCode = 1;
  }
  if (metrics.pctSeThreshold < 85) {
    console.error(
      `Acceptance failed: pctSeThreshold=${metrics.pctSeThreshold}% must be >= 85%`,
    );
    process.exitCode = 1;
  }
  if (metrics.maxItemsObserved > maxItems) {
    console.error(
      `Acceptance failed: maxItemsObserved=${metrics.maxItemsObserved} exceeds configured maxItems=${maxItems}`,
    );
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
