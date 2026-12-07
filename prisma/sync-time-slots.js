const { PrismaClient } = require('@prisma/client');

const DEFAULT_TIME_SLOTS = [
  '07:30 AM - 08:00 AM',
  '08:00 AM - 08:30 AM',
  '08:30 AM - 09:00 AM',
  '09:00 AM - 09:30 AM',
  '09:30 AM - 10:00 AM',
  '10:00 AM - 10:30 AM',
  '10:30 AM - 11:00 AM',
  '11:00 AM - 11:30 AM',
  '11:30 AM - 12:00 PM',
  '01:00 PM - 01:30 PM',
  '01:30 PM - 02:00 PM',
  '02:00 PM - 02:30 PM',
  '02:30 PM - 03:00 PM',
  '03:00 PM - 03:30 PM',
  '03:30 PM - 04:00 PM',
];

const LEGACY_REMOVED_SLOTS = ['04:00 PM - 04:30 PM', '04:30 PM - 05:00 PM'];

/**
 * Safely synchronizes TimeSlotConfig records to the 7:30 AM - 4:00 PM schedule
 * while preserving existing Appointment records and custom slot capacities.
 */
async function syncTimeSlots(prisma) {
  return prisma.$transaction(async (tx) => {
    const deleted = await tx.timeSlotConfig.deleteMany({
      where: { slot: { in: LEGACY_REMOVED_SLOTS } },
    });

    for (let index = 0; index < DEFAULT_TIME_SLOTS.length; index++) {
      const slot = DEFAULT_TIME_SLOTS[index];
      await tx.timeSlotConfig.upsert({
        where: { slot },
        update: {
          sortOrder: index,
          isActive: true,
        },
        create: {
          slot,
          maxCapacity: 10,
          isActive: true,
          sortOrder: index,
        },
      });
    }

    return {
      removedCount: deleted.count,
      totalSlots: DEFAULT_TIME_SLOTS.length,
    };
  });
}

if (require.main === module) {
  const prisma = new PrismaClient();
  syncTimeSlots(prisma)
    .then((result) => {
      console.log(
        `TimeSlotConfig synced successfully: ${result.totalSlots} active slots (07:30 AM - 04:00 PM), ${result.removedCount} legacy post-4:00 PM slot(s) removed.`
      );
    })
    .catch((err) => {
      console.error('Failed to sync TimeSlotConfig:', err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

module.exports = {
  DEFAULT_TIME_SLOTS,
  LEGACY_REMOVED_SLOTS,
  syncTimeSlots,
};
