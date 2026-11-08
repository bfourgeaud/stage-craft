#include <DmxSimple.h>

#define DMX_PRO_START_MSG 0x7E
#define DMX_PRO_LABEL_DMX 6
#define DMX_PRO_END_MSG   0xE7

const uint8_t SIGNAL_LED = 2;
const uint8_t POWER_LED = 3;
const uint8_t SERIAL_PIN = 8;
const unsigned long BAUD_RATE = 115200;
const int DMX_CHANNELS = 512;

// Variables pour suivre l'état de la connexion côté Arduino
bool hostConnected = false;
unsigned long lastPacketTime = 0;
const unsigned long TIMEOUT_MS = 2000; // 2 secondes sans paquet = déconnexion

/**
 * Fait clignoter une LED rapidement
 * @param pin    Le numéro de la broche (ex: 10)
 * @param times  Le nombre de clignotements
 */

void blinkLed(int pin, int times) {
  for (int i = 0; i < times; i++) {
    digitalWrite(pin, HIGH);
    delay(50);
    digitalWrite(pin, LOW);
    delay(50);
  }
}

// Fonction centrale pour envoyer les statuts à Rust
void sendStatus(String type, String message) {
  Serial.println("[" + type + "] " + message);
}

void emptyBuffer() {
  while(Serial.available() > 0) {
    Serial.read();
  }
}

void setup() {
  pinMode(SIGNAL_LED, OUTPUT);
  pinMode(POWER_LED, OUTPUT);
  
  digitalWrite(SIGNAL_LED, LOW);
  digitalWrite(POWER_LED, HIGH);


  // Test rapide : clignote 3 fois
  blinkLed(SIGNAL_LED,3);

  Serial.begin(BAUD_RATE);
  DmxSimple.usePin(SERIAL_PIN); 
  DmxSimple.maxChannel(DMX_CHANNELS);

  // Signal to host that BOOITED
  delay(100);
  sendStatus("SYSTEM", "BOOT_SUCCESS");
}

void loop() {
  unsigned long currentTime = millis();

  if (Serial.available() > 0) {
    // Si c'est le tout premier paquet ou qu'on s'était déconnecté
    if (!hostConnected) {
      hostConnected = true;
      sendStatus("STATUS", "CONNECTED");
    }
    lastPacketTime = currentTime;

    // 1. Recalage : on cherche le début du message
    if (Serial.peek() != DMX_PRO_START_MSG) {
      Serial.read(); 
      return;
    }

    // 2. Attente de l'entête (Start + Label + LenL + LenH)
    if (Serial.available() >= 4) {
      byte startSign = Serial.read(); // Consomme 0x7E
      byte label = Serial.read();
      byte lenL = Serial.read();
      byte lenH = Serial.read();
      int dataLength = lenL | (lenH << 8);

      if (label == DMX_PRO_LABEL_DMX) {
        digitalWrite(SIGNAL_LED, HIGH);

        // 3. Lecture des données DMX
        for (int i = 0; i < dataLength; i++) {
          while (Serial.available() == 0);
          byte val = Serial.read();
          if (i < DMX_CHANNELS) DmxSimple.write(i + 1, val);
        }

        // 4. Validation de l'octet de FIN
        while (Serial.available() == 0);
        byte endMsg = Serial.read();

        if (endMsg == DMX_PRO_END_MSG) {
          // Succès : le paquet est complet et valide
          digitalWrite(SIGNAL_LED, LOW); 
        } else {
          sendStatus("ERROR", "BAD_END_BYTE_" + String(endMsg));
          emptyBuffer();
        }
      } else {
        // MAUVAIS LABEL (ou longueur invalide)
        sendStatus("ERROR", "BAD_HEADER_LABEL_" + String(label) + "_LEN_" + String(dataLength));
        emptyBuffer();
      }
    }
  } else {
    digitalWrite(SIGNAL_LED, LOW);
    
    if (hostConnected && (currentTime - lastPacketTime > TIMEOUT_MS)) {
      hostConnected = false;
      sendStatus("STATUS", "DISCONNECTED");
    }
  }
}
