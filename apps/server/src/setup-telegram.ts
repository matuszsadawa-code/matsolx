import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import * as readline from 'readline';
import * as dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

// =============================================================
// SLOLANA — Telegram Session Generator
// Uruchom: npx tsx src/setup-telegram.ts
// =============================================================

const API_ID = parseInt(process.env.TELEGRAM_API_ID || '0');
const API_HASH = process.env.TELEGRAM_API_HASH || '';

if (!API_ID || !API_HASH) {
  console.error('❌ Brak TELEGRAM_API_ID lub TELEGRAM_API_HASH w .env');
  console.log('Dodaj do .env:');
  console.log('TELEGRAM_API_ID=24243544');
  console.log('TELEGRAM_API_HASH=bacb9cf263dd2e54b104e9c03891385a');
  process.exit(1);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => resolve(answer.trim()));
  });
}

async function main() {
  console.log('🔐 SLOLANA Telegram Session Generator\n');
  console.log(`API ID: ${API_ID}`);
  console.log(`API Hash: ${API_HASH.substring(0, 8)}...`);
  console.log('');

  const stringSession = new StringSession('');
  
  const client = new TelegramClient(stringSession, API_ID, API_HASH, {
    connectionRetries: 5,
    useWSS: true
  });

  console.log('📡 Łączenie z Telegram...');
  await client.start({
    phoneNumber: async () => await ask('📱 Numer telefonu (z kodem kraju, np. +48123456789): '),
    password: async () => await ask('🔑 Hasło 2FA (jeśli włączone, lub Enter): '),
    phoneCode: async () => await ask('📨 Kod SMS/Telegram: '),
    onError: (err: Error) => console.error('Błąd:', err.message)
  });

  console.log('\n✅ Zalogowano pomyślnie!');
  
  const sessionString = client.session.save() as unknown as string;
  console.log('\n📋 Twoja sesja (skopiuj do .env jako TELEGRAM_SESSION):');
  console.log('─'.repeat(60));
  console.log(sessionString);
  console.log('─'.repeat(60));

  // Opcjonalnie zapisz do pliku
  const envPath = path.resolve(process.cwd(), '../../.env');
  const saveToEnv = await ask('\n💾 Dodać automatycznie do .env? (y/n): ');
  
  if (saveToEnv.toLowerCase() === 'y') {
    try {
      let envContent = fs.readFileSync(envPath, 'utf-8');
      
      if (envContent.includes('TELEGRAM_SESSION=')) {
        envContent = envContent.replace(
          /TELEGRAM_SESSION=.*/,
          `TELEGRAM_SESSION=${sessionString}`
        );
      } else {
        envContent += `\nTELEGRAM_SESSION=${sessionString}\n`;
      }
      
      fs.writeFileSync(envPath, envContent);
      console.log('✅ Sesja zapisana do .env');
    } catch (err: any) {
      console.error('❌ Nie udało się zapisać do .env:', err.message);
      console.log('Skopiuj sesję ręcznie.');
    }
  }

  await client.disconnect();
  rl.close();
  
  console.log('\n🎉 Gotowe! Uruchom serwer ponownie żeby użyć Telegram.');
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
