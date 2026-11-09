// StageCraft DMX interface: behaves as an Enttec DMX USB Pro widget.
// Contract: protocol/PROTOCOL.md. Change it together with app/src-tauri/src/dmx.rs.
//
// The widget only ever answers requests and never sends text, so that any
// software speaking the Enttec API can drive it.

#include <DmxSimple.h>

#include "EnttecParser.h"

// Protocol and versions, returned by Get Widget Parameters (PROTOCOL.md, 5.2).
const uint8_t PROTOCOL_VERSION = 1;
const uint8_t FW_VERSION_MAJOR = 1;
const uint8_t FW_VERSION_MINOR = 0;
const uint8_t FW_VERSION_PATCH = 0;
const uint8_t HARDWARE_REVISION = 1;

// Enttec firmware type: 1 is "Normal DMX firmware".
const uint8_t ENTTEC_FIRMWARE_TYPE = 1;

const uint8_t SIGNAL_LED = 2;
const uint8_t POWER_LED = 3;
const uint8_t DMX_PIN = 8;
const unsigned long BAUD_RATE = 115200;

const uint16_t DMX_MAX_CHANNELS = 512;
// Shortest universe allowed by the Enttec API (25 bytes with the start code).
const uint16_t DMX_MIN_CHANNELS = 24;

// DmxSimple timing, in 10.67 us units: 88 us break, 12 us mark after break.
const uint8_t DMX_BREAK_UNITS = 9;
const uint8_t DMX_MAB_UNITS = 1;

// A message cut short for this long is dropped.
const unsigned long FRAME_TIMEOUT_MS = 100;
const unsigned long ACTIVITY_LED_MS = 200;

const uint16_t MAX_USER_CONFIG = 508;
const uint8_t USER_CONFIG_LEN = 8;
const uint8_t STATUS_LEN = 12;

EnttecParser parser;

uint16_t outputChannels = DMX_MAX_CHANNELS;
unsigned long lastByteTime = 0;
unsigned long lastFrameTime = 0;
bool hasReceivedFrame = false;
bool signalLedOn = false;
uint32_t goodFrames = 0;
uint32_t badFrames = 0;

// --- Replies -----------------------------------------------------------------

void writeHeader(uint8_t label, uint16_t length) {
  Serial.write(ENTTEC_START);
  Serial.write(label);
  Serial.write(static_cast<uint8_t>(length & 0xFF));
  Serial.write(static_cast<uint8_t>(length >> 8));
}

void writeUint32(uint32_t value) {
  for (uint8_t shift = 0; shift < 32; shift += 8) {
    Serial.write(static_cast<uint8_t>(value >> shift));
  }
}

// DmxSimple sends 11 channels per 2.04 ms timer tick, or 8 in the tick that
// also carries the break: the refresh rate depends on the universe size.
uint8_t outputRate() {
  uint16_t ticks = 1;
  if (outputChannels > 8) ticks += (outputChannels - 8 + 10) / 11;
  uint16_t rate = 490 / ticks;
  if (rate > 40) rate = 40;
  return rate < 1 ? 1 : static_cast<uint8_t>(rate);
}

void replyParameters(uint16_t requestedConfig) {
  if (requestedConfig > MAX_USER_CONFIG) requestedConfig = MAX_USER_CONFIG;

  const uint8_t userConfig[USER_CONFIG_LEN] = {
    'S', 'C', PROTOCOL_VERSION,
    FW_VERSION_MAJOR, FW_VERSION_MINOR, FW_VERSION_PATCH,
    HARDWARE_REVISION, 0,
  };

  writeHeader(LABEL_GET_PARAMS, 5 + requestedConfig);
  Serial.write(FW_VERSION_MINOR);
  Serial.write(ENTTEC_FIRMWARE_TYPE);
  Serial.write(DMX_BREAK_UNITS);
  Serial.write(DMX_MAB_UNITS);
  Serial.write(outputRate());
  for (uint16_t i = 0; i < requestedConfig; i++) {
    Serial.write(i < USER_CONFIG_LEN ? userConfig[i] : 0);
  }
  Serial.write(ENTTEC_END);
}

void replySerialNumber() {
  // The Nano has no unique ID: "not programmed", as defined by the Enttec API.
  writeHeader(LABEL_GET_SERIAL, 4);
  writeUint32(0xFFFFFFFF);
  Serial.write(ENTTEC_END);
}

void replyStatus() {
  writeHeader(LABEL_STAGECRAFT_STATUS, STATUS_LEN);
  writeUint32(millis() / 1000);
  writeUint32(goodFrames);
  writeUint32(badFrames);
  Serial.write(ENTTEC_END);
}

// --- DMX output --------------------------------------------------------------

void applyUniverse(const uint8_t* values, uint16_t channels) {
  for (uint16_t i = 0; i < channels; i++) {
    DmxSimple.write(i + 1, values[i]);
  }
  for (uint16_t i = channels; i < DMX_MIN_CHANNELS; i++) {
    DmxSimple.write(i + 1, 0);
  }

  // As on an Enttec widget, the message size sets the universe size.
  uint16_t universeSize = channels < DMX_MIN_CHANNELS ? DMX_MIN_CHANNELS : channels;
  if (universeSize != outputChannels) {
    outputChannels = universeSize;
    DmxSimple.maxChannel(outputChannels);
  }
}

void handleFrame(unsigned long now) {
  switch (parser.label()) {
    case LABEL_SEND_DMX:
      // DmxSimple can only send start code 0: other packets are not lighting data.
      if (parser.dmx()[0] == 0) {
        applyUniverse(parser.dmx() + 1, parser.length() - 1);
        lastFrameTime = now;
        hasReceivedFrame = true;
      }
      goodFrames++;
      break;

    case LABEL_GET_PARAMS:
      replyParameters(parser.firstWord());
      break;

    case LABEL_GET_SERIAL:
      replySerialNumber();
      break;

    case LABEL_STAGECRAFT_STATUS:
      replyStatus();
      break;

    // Break and MAB are fixed by DmxSimple. Everything else is ignored, as the
    // Enttec API asks of a widget that does not support a message.
    case LABEL_SET_PARAMS:
    default:
      break;
  }
}

void updateSignalLed(unsigned long now) {
  bool active = hasReceivedFrame && (now - lastFrameTime < ACTIVITY_LED_MS);
  if (active != signalLedOn) {
    signalLedOn = active;
    digitalWrite(SIGNAL_LED, active ? HIGH : LOW);
  }
}

void blinkLed(uint8_t pin, uint8_t times) {
  for (uint8_t i = 0; i < times; i++) {
    digitalWrite(pin, HIGH);
    delay(50);
    digitalWrite(pin, LOW);
    delay(50);
  }
}

void setup() {
  pinMode(SIGNAL_LED, OUTPUT);
  pinMode(POWER_LED, OUTPUT);
  digitalWrite(SIGNAL_LED, LOW);
  digitalWrite(POWER_LED, HIGH);

  DmxSimple.usePin(DMX_PIN);
  DmxSimple.maxChannel(DMX_MAX_CHANNELS);

  blinkLed(SIGNAL_LED, 3);

  Serial.begin(BAUD_RATE);
}

void loop() {
  unsigned long now = millis();

  while (Serial.available() > 0) {
    now = millis();
    lastByteTime = now;
    uint8_t byte = Serial.read();

    switch (parser.push(byte)) {
      case EnttecParser::FRAME:
        handleFrame(now);
        break;
      case EnttecParser::BAD_FRAME:
        badFrames++;
        break;
      case EnttecParser::NONE:
        break;
    }
  }

  // A message cut short (cable pulled, host stopped) must not swallow the next one.
  if (parser.isMidFrame() && (now - lastByteTime > FRAME_TIMEOUT_MS)) {
    parser.reset();
    badFrames++;
  }

  updateSignalLed(now);
}
