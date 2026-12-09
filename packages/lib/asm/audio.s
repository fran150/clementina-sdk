; Audio shared by songs and sounds.
.setcpu "65C02"
.include "cl_internal.inc"

.segment "CODE"

; Starts the audio interrupt (AUDIO_ENABLE) unless it runs. MIA firmware with
; an older audio layout than MIA_AUDIO_VERSION reads the same waveform numbers
; as other sounds, so there it starts nothing and fails with CL_ERR_AUDIO.
; Uses cl_loc.
cl_audio_on:
        lda #<(MIA_AUDIO_HEADER_OFFSET + MIA_AUDIO_HEADER_VERSION)
        sta cl_loc
        lda #>(MIA_AUDIO_HEADER_OFFSET + MIA_AUDIO_HEADER_VERSION)
        sta cl_loc+1
        lda #^(MIA_AUDIO_HEADER_OFFSET + MIA_AUDIO_HEADER_VERSION)
        sta cl_loc+2
        jsr cl_peek
        cmp #MIA_AUDIO_VERSION
        bcs :+
        lda #CL_ERR_AUDIO
        jmp cl_fail
:       lda #<(MIA_AUDIO_HEADER_OFFSET + MIA_AUDIO_HEADER_STATUS)
        sta cl_loc                  ; the same page as VERSION
        jsr cl_peek
        and #MIA_AUDIO_STATUS_ACTIVE
        bne @on
        jsr cl_wait
        stz CMD_PARAM1
        stz CMD_PARAM2
        stz CMD_PARAM3
        lda #MIA_CMD_AUDIO_ENABLE
        sta CMD_TRIGGER
@on:    clc
        rts

; A = command, X = voice: sends it with that voice's bit as the mask.
cl_voice_command:
        pha
        lda #1
:       dex
        bmi :+
        asl a
        bra :-
:       jsr cl_wait
        sta CMD_PARAM1
        stz CMD_PARAM2
        stz CMD_PARAM3
        pla
        sta CMD_TRIGGER
        rts
