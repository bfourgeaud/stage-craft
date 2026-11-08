// --- CONFIGURATION ---
const int controlPin = 2; // Pin RE/DE
const int tailleTrame = 194;

void setup() {
  // On met la pin 2 à l'état BAS pour activer le mode RÉCEPTION
  pinMode(controlPin, OUTPUT);
  digitalWrite(controlPin, LOW); 

  Serial.begin(250000); // Vitesse DMX
}

void loop() {
  // 1. Attendre le BREAK (silence long)
  if (pulseIn(0, LOW, 100000) > 80) {
    delayMicroseconds(10);
    
    // On vide le buffer série entrant de l'Arduino
    while(Serial.available() > 0) Serial.read();

    // 2. Attendre le Start Code (le premier 0 après le break)
    while (Serial.available() == 0);
    if (Serial.read() == 0) {
      
      // 3. Envoyer le marqueur de début au PC
      Serial.print('!');
      
      // 4. Lire et envoyer les x canaux
      for (int i = 0; i < tailleTrame; i++) {
        while (Serial.available() == 0);
        Serial.write(Serial.read());
      }
      
    }
  }
}
