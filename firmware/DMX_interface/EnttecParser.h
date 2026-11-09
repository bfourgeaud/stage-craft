#ifndef ENTTEC_PARSER_H
#define ENTTEC_PARSER_H

#include <stdint.h>

// Byte-at-a-time decoder for the Enttec DMX USB Pro message format.
// See protocol/PROTOCOL.md, section 3.
//
// It never blocks and has no Arduino dependency, so the same code can be
// compiled for the PC and checked against the protocol test vectors.

const uint8_t ENTTEC_START = 0x7E;
const uint8_t ENTTEC_END = 0xE7;

const uint8_t LABEL_GET_PARAMS = 3;
const uint8_t LABEL_SET_PARAMS = 4;
const uint8_t LABEL_SEND_DMX = 6;
const uint8_t LABEL_GET_SERIAL = 10;
const uint8_t LABEL_STAGECRAFT_STATUS = 128;

const uint16_t ENTTEC_MAX_DATA = 600;
// DMX start code + 512 channels.
const uint16_t ENTTEC_MAX_DMX_DATA = 513;

class EnttecParser {
 public:
  enum Result : uint8_t { NONE, FRAME, BAD_FRAME };

  // Feeds one byte. FRAME: a complete, valid message is available until the
  // next call. BAD_FRAME: a message was rejected, the parser has resynchronised.
  Result push(uint8_t byte) {
    switch (state_) {
      case WAIT_START:
        if (byte == ENTTEC_START) state_ = READ_LABEL;
        return NONE;

      case READ_LABEL:
        label_ = byte;
        state_ = READ_LEN_LSB;
        return NONE;

      case READ_LEN_LSB:
        length_ = byte;
        state_ = READ_LEN_MSB;
        return NONE;

      case READ_LEN_MSB:
        length_ |= static_cast<uint16_t>(byte) << 8;
        position_ = 0;
        if (!lengthIsValid()) {
          state_ = WAIT_START;
          return BAD_FRAME;
        }
        state_ = length_ == 0 ? READ_END : READ_DATA;
        return NONE;

      case READ_DATA:
        if (label_ == LABEL_SEND_DMX) {
          dmx_[position_] = byte;
        } else if (position_ < sizeof(head_)) {
          head_[position_] = byte;
        }
        if (++position_ == length_) state_ = READ_END;
        return NONE;

      case READ_END:
        if (byte == ENTTEC_END) {
          state_ = WAIT_START;
          return FRAME;
        }
        // The rejected byte may be the start of the next message.
        state_ = byte == ENTTEC_START ? READ_LABEL : WAIT_START;
        return BAD_FRAME;
    }
    state_ = WAIT_START;
    return NONE;
  }

  void reset() { state_ = WAIT_START; }

  bool isMidFrame() const { return state_ != WAIT_START; }
  uint8_t label() const { return label_; }
  uint16_t length() const { return length_; }

  // Label 6 data: the start code, then the channels.
  const uint8_t* dmx() const { return dmx_; }

  // First two data bytes of the other labels, as a little-endian integer.
  uint16_t firstWord() const {
    if (length_ < 2) return 0;
    return head_[0] | (static_cast<uint16_t>(head_[1]) << 8);
  }

 private:
  enum State : uint8_t {
    WAIT_START,
    READ_LABEL,
    READ_LEN_LSB,
    READ_LEN_MSB,
    READ_DATA,
    READ_END,
  };

  bool lengthIsValid() const {
    if (label_ == LABEL_SEND_DMX) {
      return length_ >= 1 && length_ <= ENTTEC_MAX_DMX_DATA;
    }
    return length_ <= ENTTEC_MAX_DATA;
  }

  State state_ = WAIT_START;
  uint8_t label_ = 0;
  uint16_t length_ = 0;
  uint16_t position_ = 0;
  uint8_t head_[2] = {0, 0};
  uint8_t dmx_[ENTTEC_MAX_DMX_DATA];
};

#endif
