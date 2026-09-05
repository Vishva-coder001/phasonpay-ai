import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const catalogItems = [
  {
    name: "USB-C to USB-C Cable (1m)",
    priceInPaise: 299,
    currency: "INR",
    category: "Cables",
    attributes: { length: "1m", rating: "60W", material: "Nylon braided" },
    stock: 200,
  },
  {
    name: "65W GaN Charger",
    priceInPaise: 1499,
    currency: "INR",
    category: "Chargers",
    attributes: { wattage: "65W", ports: 2, type: "USB-C PD" },
    stock: 75,
  },
  {
    name: "Wireless Mouse",
    priceInPaise: 799,
    currency: "INR",
    category: "Peripherals",
    attributes: { connectivity: "2.4GHz + Bluetooth", dpi: 1600, battery: "AA x1" },
    stock: 120,
  },
  {
    name: "Mechanical Keyboard (TKL)",
    priceInPaise: 2499,
    currency: "INR",
    category: "Peripherals",
    attributes: { layout: "TKL", switches: "Brown tactile", backlight: "RGB" },
    stock: 40,
  },
  {
    name: "Laptop Stand (Aluminum)",
    priceInPaise: 1299,
    currency: "INR",
    category: "Accessories",
    attributes: { material: "Aluminum", adjustable: true, maxLaptopSize: "17 inch" },
    stock: 60,
  },
  {
    name: "Webcam 1080p",
    priceInPaise: 1999,
    currency: "INR",
    category: "Peripherals",
    attributes: { resolution: "1080p", fps: 30, mic: "Built-in dual mic" },
    stock: 50,
  },
  {
    name: "USB-C Hub (7-in-1)",
    priceInPaise: 2999,
    currency: "INR",
    category: "Accessories",
    attributes: { ports: ["USB-A x2", "HDMI", "SD", "microSD", "USB-C PD", "Ethernet"] },
    stock: 35,
  },
  {
    name: "Earbuds (ANC)",
    priceInPaise: 3499,
    currency: "INR",
    category: "Audio",
    attributes: { anc: true, battery: "30h total", ipx: "IPX4" },
    stock: 80,
  },
  {
    name: "Portable SSD 500GB",
    priceInPaise: 3999,
    currency: "INR",
    category: "Storage",
    attributes: { capacity: "500GB", interface: "USB 3.2 Gen 2", readSpeed: "1050 MB/s" },
    stock: 45,
  },
  {
    name: "Screen Protector (15 inch)",
    priceInPaise: 499,
    currency: "INR",
    category: "Accessories",
    attributes: { size: "15.6 inch", type: "Matte anti-glare", coating: "Anti-fingerprint" },
    stock: 300,
  },
];

const defaultSettings = {
  paymentMode: "autonomous" as const,
  maxSpendPerTxn: 500000,    // ₹5,000 in paise
  maxSpendPerRun: 2000000,   // ₹20,000 in paise
  maxTxnPerRun: 5,
  killSwitchActive: false,
  consecutiveRejectionLimit: 3,
};

async function main() {
  console.log("Seeding database...");

  // Wipe and re-insert catalog (safe for hackathon re-seeds)
  console.log("Clearing existing catalog items...");
  await prisma.catalogItem.deleteMany();

  console.log(`Inserting ${catalogItems.length} catalog items...`);
  await prisma.catalogItem.createMany({ data: catalogItems });

  // Upsert MerchantSettings — keep the single row, update if exists
  const existing = await prisma.merchantSettings.findFirst();
  if (existing) {
    await prisma.merchantSettings.update({
      where: { id: existing.id },
      data: defaultSettings,
    });
    console.log("Updated existing MerchantSettings.");
  } else {
    await prisma.merchantSettings.create({ data: defaultSettings });
    console.log("Created default MerchantSettings.");
  }

  const count = await prisma.catalogItem.count();
  console.log(`Seed complete. ${count} catalog items in database.`);
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
