import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as Print from 'expo-print';
import { inArray } from 'drizzle-orm';
import { db } from '@/db/client';
import {
  animals,
  birthRecords,
  breedingEvents,
  customerPayments,
  customers,
  deliveries,
  expenses,
  eggRecords,
  flockEvents,
  flocks,
  hatchBatches,
  healthLogs,
  incomeEntries,
  milkRecords,
  reminderSchedules,
  settings,
  supplierPayments,
  suppliers,
  type Animal,
  type BirthRecord,
  type BreedingEvent,
  type Customer,
  type CustomerPayment,
  type Delivery,
  type Expense,
  type EggRecord,
  type Flock,
  type FlockEvent,
  type HatchBatch,
  type HealthLog,
  type IncomeEntry,
  type MilkRecord,
  type ReminderSchedule,
  type Supplier,
  type SupplierPayment,
} from '@/db/schema';
import { getSettings, updateSettings } from '@/db/reminders';
import { todayYmd } from '@/lib/license/status';
import { buildBackupReportHtml } from './backupReport';

export const BACKUP_FORMAT = 'herdcare-backup';
export const BACKUP_VERSION = 1;

/**
 * A backup bundle.
 *
 * Deliberately JSON rather than a copy of the SQLite file: it can be inspected, validated and
 * migrated across schema versions, and restoring it can *merge* rather than blindly overwrite.
 * The `reminders` table is intentionally excluded — it is a projection of the event log and is
 * rebuilt automatically after a restore.
 */
export interface BackupBundle {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  counts: Record<string, number>;
  data: {
    animals: Animal[];
    breedingEvents: BreedingEvent[];
    birthRecords: BirthRecord[];
    healthLogs: HealthLog[];
    milkRecords: MilkRecord[];
    expenses: Expense[];
    incomeEntries: IncomeEntry[];
    flocks: Flock[];
    flockEvents: FlockEvent[];
    eggRecords: EggRecord[];
    hatchBatches: HatchBatch[];
    suppliers: Supplier[];
    supplierPayments: SupplierPayment[];
    customers: Customer[];
    deliveries: Delivery[];
    customerPayments: CustomerPayment[];
    reminderSchedules: ReminderSchedule[];
    settings: Record<string, unknown>[];
  };
}

function dateStamp(date = new Date()): string {
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;
}

export async function buildBackup(): Promise<BackupBundle> {
  const [
    animalRows,
    breedingRows,
    birthRows,
    healthRows,
    milkRows,
    expenseRows,
    incomeRows,
    flockRows,
    flockEventRows,
    eggRows,
    hatchRows,
    supplierRows,
    supplierPaymentRows,
    customerRows,
    deliveryRows,
    paymentRows,
    scheduleRows,
    settingsRows,
  ] = await Promise.all([
    db.select().from(animals),
    db.select().from(breedingEvents),
    db.select().from(birthRecords),
    db.select().from(healthLogs),
    db.select().from(milkRecords),
    db.select().from(expenses),
    db.select().from(incomeEntries),
    db.select().from(flocks),
    db.select().from(flockEvents),
    db.select().from(eggRecords),
    db.select().from(hatchBatches),
    db.select().from(suppliers),
    db.select().from(supplierPayments),
    db.select().from(customers),
    db.select().from(deliveries),
    db.select().from(customerPayments),
    db.select().from(reminderSchedules),
    db.select().from(settings),
  ]);

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    counts: {
      animals: animalRows.length,
      breedingEvents: breedingRows.length,
      birthRecords: birthRows.length,
      healthLogs: healthRows.length,
      milkRecords: milkRows.length,
      expenses: expenseRows.length,
      incomeEntries: incomeRows.length,
      flocks: flockRows.length,
      flockEvents: flockEventRows.length,
      eggRecords: eggRows.length,
      hatchBatches: hatchRows.length,
      suppliers: supplierRows.length,
      supplierPayments: supplierPaymentRows.length,
      customers: customerRows.length,
      deliveries: deliveryRows.length,
      customerPayments: paymentRows.length,
      reminderSchedules: scheduleRows.length,
    },
    data: {
      animals: animalRows,
      breedingEvents: breedingRows,
      birthRecords: birthRows,
      healthLogs: healthRows,
      milkRecords: milkRows,
      expenses: expenseRows,
      incomeEntries: incomeRows,
      flocks: flockRows,
      flockEvents: flockEventRows,
      eggRecords: eggRows,
      hatchBatches: hatchRows,
      suppliers: supplierRows,
      supplierPayments: supplierPaymentRows,
      customers: customerRows,
      deliveries: deliveryRows,
      customerPayments: paymentRows,
      reminderSchedules: scheduleRows,
      settings: settingsRows as unknown as Record<string, unknown>[],
    },
  };
}

export interface ExportResult {
  fileName: string;
  uri: string;
  counts: Record<string, number>;
  mimeType: string;
}

/**
 * Opens the phone's share window for a finished file.
 *
 * Callers must not keep a spinner running on this. On Android the promise only settles when the
 * share window reports back, and many phones never report back once the farmer has picked WhatsApp
 * or Drive, so waiting on it is what used to leave "Back up my records" loading forever.
 */
export async function shareFile(file: ExportResult): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone has no way to share files.');
  await Sharing.shareAsync(file.uri, {
    mimeType: file.mimeType,
    dialogTitle: file.mimeType === 'application/pdf' ? 'Save your HerdCare records' : 'Save your HerdCare technical backup',
    UTI: file.mimeType === 'application/pdf' ? 'com.adobe.pdf' : 'public.json',
  });
}

/** Rejects if `promise` has not settled after `ms`, so a stuck native call cannot hang a button. */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Renders the records as a PDF report, ready for the OS share sheet — this is the default,
 * farmer-facing "Back up my records" action. Unlike the JSON export below, a PDF can be opened
 * and actually read by anyone (the farmer, a vet, a buyer) without the app, which is the whole
 * point of it existing separately from the technical backup.
 *
 * A PDF cannot be reliably parsed back into structured data, so it does not feed Restore — see
 * `exportJsonBackup` for that. Creating either counts toward "the farmer now holds an external
 * copy", so both update `lastBackupAt`.
 */
export async function exportPdfReport(): Promise<ExportResult> {
  const bundle = await buildBackup();
  const html = buildBackupReportHtml(bundle);
  const { uri: printUri } = await withTimeout(
    Print.printToFileAsync({ html, base64: false }),
    45_000,
    'Making the report took too long. Close HerdCare, open it again and try once more.',
  );

  // printToFileAsync names the file itself; renaming it gives the share sheet and the farmer's
  // downloads folder something identifiable instead of a random cache filename.
  const fileName = `herdcare-records-${dateStamp()}.pdf`;
  const file = new File(printUri);
  const renamed = new File(Paths.cache, fileName);
  if (renamed.exists) renamed.delete();
  file.moveSync(renamed);

  await updateSettings({ lastBackupAt: new Date().toISOString() });
  return { fileName, uri: renamed.uri, counts: bundle.counts, mimeType: 'application/pdf' };
}

/**
 * Writes the full structured backup, ready for the OS share sheet. This is the file
 * "Restore from a backup" reads — a farmer who only ever shares the PDF report has a readable
 * record but nothing that can repopulate a new phone, so Settings surfaces this as a distinct,
 * clearly-labelled second action rather than folding it into the PDF button.
 */
export async function exportJsonBackup(): Promise<ExportResult> {
  const bundle = await buildBackup();
  const fileName = `herdcare-backup-${dateStamp()}.json`;
  const file = new File(Paths.cache, fileName);

  if (file.exists) file.delete();
  file.create();
  file.write(JSON.stringify(bundle, null, 2));

  await updateSettings({ lastBackupAt: new Date().toISOString() });
  return { fileName, uri: file.uri, counts: bundle.counts, mimeType: 'application/json' };
}

export class BackupFormatError extends Error {}

function parseBundle(raw: string): BackupBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BackupFormatError('That file is not a HerdCare backup.');
  }

  const bundle = parsed as Partial<BackupBundle>;
  if (bundle?.format !== BACKUP_FORMAT) {
    throw new BackupFormatError('That file is not a HerdCare backup.');
  }
  if (typeof bundle.version !== 'number' || bundle.version > BACKUP_VERSION) {
    throw new BackupFormatError('That backup was made by a newer version of HerdCare. Update the app first.');
  }
  if (!bundle.data || !Array.isArray(bundle.data.animals)) {
    throw new BackupFormatError('That backup file looks damaged.');
  }
  return bundle as BackupBundle;
}

export interface RestoreSummary {
  added: Record<string, number>;
  updated: number;
  skipped: number;
  exportedAt: string;
}

const idSet = (rows: { id: string }[]) => new Set(rows.map((row) => row.id));

type AddedKey = keyof RestoreSummary['added'];

/**
 * Merges a backup into the local database.
 *
 * Merge, never replace: restoring an older backup must not destroy records made since. Animals
 * carry `updatedAt` so the newer copy wins; logged events are immutable in this app, so an id we
 * already hold is simply left alone.
 *
 * All the records go in inside one transaction. Before, each row was its own awaited write and
 * its own disk flush, so a large farm took a long time to restore, and a row that failed part way
 * left the phone holding half a restore. Now it is all or nothing, and one flush.
 */
export async function restoreBackup(bundle: BackupBundle): Promise<RestoreSummary> {
  const summary: RestoreSummary = {
    added: {
      animals: 0,
      breedingEvents: 0,
      birthRecords: 0,
      healthLogs: 0,
      milkRecords: 0,
      expenses: 0,
      incomeEntries: 0,
      flocks: 0,
      flockEvents: 0,
      eggRecords: 0,
      hatchBatches: 0,
      suppliers: 0,
      supplierPayments: 0,
      customers: 0,
      deliveries: 0,
      customerPayments: 0,
      reminderSchedules: 0,
    },
    updated: 0,
    skipped: 0,
    exportedAt: bundle.exportedAt,
  };

  db.transaction((tx) => {
    /**
     * Adds the rows whose id is not here yet. `ownerOf` names the record a row belongs to; when
     * that owner is missing the row is dropped, since foreign keys are not enforced in SQLite and
     * an orphan would be stored but never reachable. `adjust` rewrites a row before it goes in.
     */
    function merge<T extends { id: string }>(
      table: any,
      rows: T[] | undefined,
      key: AddedKey,
      options: { ownerOf?: (row: T) => string | null | undefined; owners?: Set<string>; adjust?: (row: T) => T } = {},
    ): Set<string> {
      const known = idSet(tx.select({ id: table.id }).from(table).all() as { id: string }[]);
      for (const row of rows ?? []) {
        if (!row?.id || known.has(row.id)) {
          summary.skipped++;
          continue;
        }
        if (options.ownerOf && options.owners) {
          const owner = options.ownerOf(row);
          if (!owner || !options.owners.has(owner)) {
            summary.skipped++;
            continue;
          }
        }
        tx.insert(table).values(options.adjust ? options.adjust(row) : row).run();
        known.add(row.id);
        summary.added[key]++;
      }
      return known;
    }

    // Animals first: the event tables reference them. Read once into a map, rather than one query
    // per animal, to decide whether the incoming copy is newer.
    const localAnimals = new Map(
      tx.select({ id: animals.id, updatedAt: animals.updatedAt }).from(animals).all().map((row) => [row.id, row.updatedAt]),
    );
    for (const animal of bundle.data.animals) {
      if (!animal?.id) continue;
      const current = localAnimals.get(animal.id);
      if (current !== undefined) {
        if (animal.updatedAt > current) {
          tx.update(animals).set(animal).where(inArray(animals.id, [animal.id])).run();
          summary.updated++;
        } else {
          summary.skipped++;
        }
        continue;
      }
      tx.insert(animals).values(animal).run();
      localAnimals.set(animal.id, animal.updatedAt);
      summary.added.animals++;
    }
    const knownAnimals = new Set(localAnimals.keys());

    merge(breedingEvents, bundle.data.breedingEvents, 'breedingEvents', { ownerOf: (r) => r.animalId, owners: knownAnimals });
    merge(birthRecords, bundle.data.birthRecords, 'birthRecords', { ownerOf: (r) => r.motherId, owners: knownAnimals });
    merge(healthLogs, bundle.data.healthLogs, 'healthLogs', { ownerOf: (r) => r.animalId, owners: knownAnimals });
    merge(milkRecords, bundle.data.milkRecords, 'milkRecords', { ownerOf: (r) => r.animalId, owners: knownAnimals });

    // Money is restored even when the animal it referenced is gone: the transaction still happened,
    // so the link is dropped rather than the record. Losing it would understate the farmer's books.
    const knownSuppliers = merge(suppliers, bundle.data.suppliers, 'suppliers');
    merge(supplierPayments, bundle.data.supplierPayments, 'supplierPayments', {
      ownerOf: (r) => r.supplierId,
      owners: knownSuppliers,
    });
    merge(expenses, bundle.data.expenses, 'expenses', {
      adjust: (r) => ({
        ...r,
        animalId: r.animalId && knownAnimals.has(r.animalId) ? r.animalId : null,
        supplierId: r.supplierId && knownSuppliers.has(r.supplierId) ? r.supplierId : null,
      }),
    });
    merge(incomeEntries, bundle.data.incomeEntries, 'incomeEntries', {
      adjust: (r) => ({ ...r, animalId: r.animalId && knownAnimals.has(r.animalId) ? r.animalId : null }),
    });

    // Flocks stand alone, so they go in before their own events. An event or egg collection with no
    // flock would silently distort a bird count or count toward nothing, so it is dropped.
    const knownFlocks = merge(flocks, bundle.data.flocks, 'flocks');
    merge(flockEvents, bundle.data.flockEvents, 'flockEvents', { ownerOf: (r) => r.flockId, owners: knownFlocks });
    merge(eggRecords, bundle.data.eggRecords, 'eggRecords', { ownerOf: (r) => r.flockId, owners: knownFlocks });
    // Both flock links are optional, so a batch outlives a flock that did not come back.
    merge(hatchBatches, bundle.data.hatchBatches, 'hatchBatches', {
      adjust: (r) => ({
        ...r,
        sourceFlockId: r.sourceFlockId && knownFlocks.has(r.sourceFlockId) ? r.sourceFlockId : null,
        resultingFlockId: r.resultingFlockId && knownFlocks.has(r.resultingFlockId) ? r.resultingFlockId : null,
      }),
    });

    // A delivery or payment with no customer would leave money floating against nobody, which is
    // worse than losing the row: the balance it belongs to could never be reached again.
    const knownCustomers = merge(customers, bundle.data.customers, 'customers');
    merge(deliveries, bundle.data.deliveries, 'deliveries', { ownerOf: (r) => r.customerId, owners: knownCustomers });
    merge(customerPayments, bundle.data.customerPayments, 'customerPayments', {
      ownerOf: (r) => r.customerId,
      owners: knownCustomers,
    });

    merge(reminderSchedules, bundle.data.reminderSchedules, 'reminderSchedules');
  });

  // Preferences travel with the backup so a farmer setting up a replacement phone does not have
  // to rebuild them from memory. `lastBackupAt` is deliberately excluded: it describes this
  // device's own backup history, and importing someone else's would make the "your records are
  // not backed up" nudge lie.
  // The `cloud_account` table is absent for the same reason as `licenses` below: it holds this
  // phone's device token, and a backup file carrying one would hand over the farmer's cloud
  // account to whoever they gave the file to.
  //
  // The `licenses` table is deliberately absent from this whole file. A backup is a file a farmer
  // can hand to anyone, and an activation travelling inside one would unlock every phone it
  // reached. Renewal is a code from an agent, not something restored.
  //
  // The trial start is the one preference that unlocks something, and a backup is a JSON file anyone
  // can edit. So it can only ever move the trial *earlier* (continuing an older trial on a new
  // phone, which is the point of carrying it), never later. The clock mark stays this phone's own.
  const [incomingSettings] = bundle.data.settings ?? [];
  if (incomingSettings) {
    const {
      id: _id,
      lastBackupAt: _lastBackupAt,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      clockHighWater: _clockHighWater,
      trialStartedAt: incomingTrialStart,
      ...preferences
    } = incomingSettings as Record<string, unknown>;
    const local = await getSettings();
    if (
      typeof incomingTrialStart === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(incomingTrialStart) &&
      incomingTrialStart <= todayYmd() &&
      (!local.trialStartedAt || incomingTrialStart < local.trialStartedAt)
    ) {
      preferences.trialStartedAt = incomingTrialStart;
    }
    if (Object.keys(preferences).length > 0) {
      await updateSettings(preferences as Parameters<typeof updateSettings>[0]);
    }
  }

  return summary;
}

export interface PickedBackup {
  bundle: BackupBundle;
  fileName: string;
}

/** Opens the system file picker and parses the chosen backup. Returns null if the farmer cancels. */
export async function pickBackupFile(): Promise<PickedBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({
    // Some file providers report a JSON backup as octet-stream, so the filter stays wide and the
    // real check happens when the contents are parsed.
    type: ['application/json', 'text/plain', 'application/octet-stream', '*/*'],
    copyToCacheDirectory: true,
  });

  if (result.canceled || !result.assets?.[0]) return null;

  const asset = result.assets[0];
  const file = new File(asset.uri);
  return { bundle: parseBundle(file.textSync()), fileName: asset.name ?? 'backup.json' };
}
