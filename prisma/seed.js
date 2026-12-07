const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const { syncTimeSlots } = require('./sync-time-slots');

const prisma = new PrismaClient();

async function main() {
  console.log('--- Seeding Database (Admin, Cashiers, Kiosk) ---');

  // Require explicit credentials from environment variables (never hardcode default passwords)
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || '').toLowerCase().trim();
  const adminPasswordRaw = process.env.SEED_ADMIN_PASSWORD || '';
  const cashierEmail = (process.env.SEED_CASHIER_EMAIL || 'cashier@ua.edu.ph').toLowerCase().trim();
  const cashierPasswordRaw = process.env.SEED_CASHIER_PASSWORD || adminPasswordRaw;
  const cashier2Email = (process.env.SEED_CASHIER2_EMAIL || 'cashier2@ua.edu.ph').toLowerCase().trim();
  const cashier2PasswordRaw = process.env.SEED_CASHIER2_PASSWORD || cashierPasswordRaw;
  const kioskEmail = (process.env.SEED_KIOSK_EMAIL || 'kiosk@ua.edu.ph').toLowerCase().trim();
  const kioskPasswordRaw = process.env.SEED_KIOSK_PASSWORD || adminPasswordRaw;

  if (!adminEmail || !adminPasswordRaw) {
    throw new Error(
      'FATAL: SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD environment variables are required to run seed.js.'
    );
  }

  // Safety guard: refuse to wipe existing data unless explicitly authorized
  const allowDbWipe =
    process.env.ALLOW_DB_WIPE === 'true' || process.argv.includes('--force');

  if (!allowDbWipe) {
    throw new Error(
      'FATAL: Database wipe blocked. Pass --force or set ALLOW_DB_WIPE=true to confirm wiping and re-seeding.'
    );
  }

  await prisma.notification.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.user.deleteMany();

  const salt = await bcrypt.genSalt(10);
  const adminPassword = await bcrypt.hash(adminPasswordRaw, salt);
  const cashierPassword = await bcrypt.hash(cashierPasswordRaw, salt);
  const cashier2Password = await bcrypt.hash(cashier2PasswordRaw, salt);
  const kioskPassword = await bcrypt.hash(kioskPasswordRaw, salt);

  await prisma.user.create({
    data: {
      email: adminEmail,
      passwordHash: adminPassword,
      role: 'ADMIN',
      firstName: 'Finance',
      lastName: 'Director',
      phone: '+63 917 123 4567',
    },
  });

  await prisma.user.create({
    data: {
      email: cashierEmail,
      passwordHash: cashierPassword,
      role: 'STAFF',
      firstName: 'Elena',
      lastName: 'Reyes',
      phone: '+63 918 987 6543',
    },
  });

  await prisma.user.create({
    data: {
      email: cashier2Email,
      passwordHash: cashier2Password,
      role: 'STAFF',
      firstName: 'Mark',
      lastName: 'Santos',
      phone: '+63 918 987 6544',
    },
  });

  await prisma.user.create({
    data: {
      email: kioskEmail,
      passwordHash: kioskPassword,
      role: 'KIOSK',
      firstName: 'Door',
      lastName: 'Kiosk Terminal',
      phone: '+63 918 000 0001',
    },
  });

  const slotResult = await syncTimeSlots(prisma);
  console.log(`Synced ${slotResult.totalSlots} TimeSlotConfig records (07:30 AM - 04:00 PM).`);

  console.log('Seeding finished successfully!');
  console.log(`System accounts provisioned: ${adminEmail}, ${cashierEmail}, ${cashier2Email}, ${kioskEmail}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
