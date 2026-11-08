#include <DmxSimple.h>

const int maxChannels = 10;

void setup() {
  // On définit la pin de sortie (DI du MAX485 branché sur Pin 3)
  DmxSimple.usePin(3);
  
  // On fixe le nombre de canaux à émettre (10 pour ta barre LED)
  DmxSimple.maxChannel(maxChannels);
  
  // Initialisation : Tout à 0
  for (int i = 1; i <= maxChannels; i++) {
    DmxSimple.write(i, 0);
  }
}

void loop() {
  // Test du CANAL 1
  testerCanal(1);
}

// Fonction pour allumer un canal seul pendant 4 secondes
void testerCanal(int numCanal) {
  // 1. On éteint tout par sécurité
  setAll(0);
  
  // 2. On allume le canal cible à fond
  DmxSimple.write(numCanal, 255);
  delay(4000); // On attend 4 secondes
  
  // 3. On éteint le canal
  DmxSimple.write(numCanal, 0);
  delay(4000); // On attend 4 secondes
}

void setAll(int value) {
  for (int i = 1; i <= maxChannels; i++) {
    DmxSimple.write(i, value);
  }
}
