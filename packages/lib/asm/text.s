; Text: characters written left to right from a cursor on the overlay or on
; a background table, each with the current attribute. A character's tile
; is its code plus the text base (0 when the font sits at its ASCII codes).
; The cursor keeps its place between calls until the next TextAt.
.setcpu "65C02"
.include "cl_internal.inc"

CL_IDX_TXT  = $43           ; tiles, on window A
CL_IDX_TXTA = $44           ; attributes, on window B

.segment "BSS"
txt_layer: .res 1           ; 0: the overlay; 1-8: background table 0-7
txt_attr:  .res 1
txt_base:  .res 1
txt_tmp:   .res 3
txt_dec:   .res 5

.segment "RODATA"
txt_lo: .lobytes MIA_VIDEO_OVERLAY_NT_OFFSET, MIA_VIDEO_BG_NT_OFFSET, MIA_VIDEO_BG_NT_OFFSET + 1000, MIA_VIDEO_BG_NT_OFFSET + 2000, MIA_VIDEO_BG_NT_OFFSET + 3000
        .lobytes MIA_VIDEO_BG_NT_OFFSET + 4000, MIA_VIDEO_BG_NT_OFFSET + 5000, MIA_VIDEO_BG_NT_OFFSET + 6000, MIA_VIDEO_BG_NT_OFFSET + 7000
txt_hi: .hibytes MIA_VIDEO_OVERLAY_NT_OFFSET, MIA_VIDEO_BG_NT_OFFSET, MIA_VIDEO_BG_NT_OFFSET + 1000, MIA_VIDEO_BG_NT_OFFSET + 2000, MIA_VIDEO_BG_NT_OFFSET + 3000
        .hibytes MIA_VIDEO_BG_NT_OFFSET + 4000, MIA_VIDEO_BG_NT_OFFSET + 5000, MIA_VIDEO_BG_NT_OFFSET + 6000, MIA_VIDEO_BG_NT_OFFSET + 7000
txt_bank: .bankbytes MIA_VIDEO_OVERLAY_NT_OFFSET, MIA_VIDEO_BG_NT_OFFSET, MIA_VIDEO_BG_NT_OFFSET + 1000, MIA_VIDEO_BG_NT_OFFSET + 2000, MIA_VIDEO_BG_NT_OFFSET + 3000
        .bankbytes MIA_VIDEO_BG_NT_OFFSET + 4000, MIA_VIDEO_BG_NT_OFFSET + 5000, MIA_VIDEO_BG_NT_OFFSET + 6000, MIA_VIDEO_BG_NT_OFFSET + 7000
; attributes are this far after the tiles
txt_alo: .lobytes MIA_VIDEO_OVERLAY_ATTR_OFFSET - MIA_VIDEO_OVERLAY_NT_OFFSET, MIA_VIDEO_BG_ATTR_OFFSET - MIA_VIDEO_BG_NT_OFFSET
txt_ahi: .hibytes MIA_VIDEO_OVERLAY_ATTR_OFFSET - MIA_VIDEO_OVERLAY_NT_OFFSET, MIA_VIDEO_BG_ATTR_OFFSET - MIA_VIDEO_BG_NT_OFFSET
pow_lo:  .lobytes 10000, 1000, 100, 10, 1
pow_hi:  .hibytes 10000, 1000, 100, 10, 1

.segment "CODE"

; TextLayer layer (A): 0 the overlay, 1-8 background table 0-7.
cl_text_layer:
        sta txt_layer
        rts

; TextAttr attribute (A): the attribute byte of the characters that follow.
cl_text_attr:
        sta txt_attr
        rts

; TextBase base (A): added to each character code to make its tile.
cl_text_base:
        sta txt_base
        rts

; TextAt column (a0), row (a1): moves the cursor.
cl_text_at:
        lda cl_a1               ; row * 40 + column
        sta cl_mul
        stz cl_mul+1
        lda #40
        ldx #0
        jsr cl_mul16
        clc
        lda cl_prod
        adc cl_a0
        sta cl_prod
        bcc :+
        inc cl_prod+1
:       ldx txt_layer
        clc
        lda txt_lo,x
        adc cl_prod
        sta txt_tmp
        lda txt_hi,x
        adc cl_prod+1
        sta txt_tmp+1
        lda txt_bank,x
        adc #0
        sta txt_tmp+2
        jsr cl_wait
        lda #CL_IDX_TXT         ; window A: the tile
        sta IDXA_SELECT
        lda #CFG_IDXA_FLAGS
        sta CFG_SELECT
        lda #(1 << IDX_FLAG_W_STP_ENA)
        sta CFG_PORT
        lda #CFG_IDXA_STP_L
        sta CFG_SELECT
        lda #1
        sta CFG_PORT
        lda #CFG_IDXA_STP_H
        sta CFG_SELECT
        stz CFG_PORT
        lda #CFG_IDXA_ADDR_H
        sta CFG_SELECT
        lda txt_tmp+2
        sta CFG_PORT
        lda #CFG_IDXA_ADDR_M
        sta CFG_SELECT
        lda txt_tmp+1
        sta CFG_PORT
        lda #CFG_IDXA_ADDR_L
        sta CFG_SELECT
        lda txt_tmp
        sta CFG_PORT
        ldx #0                  ; the attribute: overlay or background distance
        lda txt_layer
        beq :+
        inx
:       clc
        lda txt_tmp
        adc txt_alo,x
        sta txt_tmp
        lda txt_tmp+1
        adc txt_ahi,x
        sta txt_tmp+1
        lda txt_tmp+2
        adc #0
        sta txt_tmp+2
        lda #CL_IDX_TXTA        ; window B: the attribute
        sta IDXB_SELECT
        lda #CFG_IDXB_FLAGS
        sta CFG_SELECT
        lda #(1 << IDX_FLAG_W_STP_ENA)
        sta CFG_PORT
        lda #CFG_IDXB_STP_L
        sta CFG_SELECT
        lda #1
        sta CFG_PORT
        lda #CFG_IDXB_STP_H
        sta CFG_SELECT
        stz CFG_PORT
        lda #CFG_IDXB_ADDR_H
        sta CFG_SELECT
        lda txt_tmp+2
        sta CFG_PORT
        lda #CFG_IDXB_ADDR_M
        sta CFG_SELECT
        lda txt_tmp+1
        sta CFG_PORT
        lda #CFG_IDXB_ADDR_L
        sta CFG_SELECT
        lda txt_tmp
        sta CFG_PORT
        clc
        rts

; PrintChar character (A): writes it at the cursor and moves on. Keeps X, Y.
cl_print_char:
        pha
        lda #CL_IDX_TXT
        sta IDXA_SELECT
        lda #CL_IDX_TXTA
        sta IDXB_SELECT
        pla
put:    clc
        adc txt_base
        sta IDXA_PORT
        lda txt_attr
        sta IDXB_PORT
        rts

; PrintStr string (a0/a1): a zero-terminated string.
cl_print_str:
        lda #CL_IDX_TXT
        sta IDXA_SELECT
        lda #CL_IDX_TXTA
        sta IDXB_SELECT
        ldy #0
:       lda (cl_a0),y
        beq :+
        jsr put
        iny
        bne :-
:       clc
        rts

; PrintBcd value (A): two decimal digits from a BCD byte.
cl_print_bcd:
        pha
        lsr a
        lsr a
        lsr a
        lsr a
        ora #'0'
        jsr cl_print_char
        pla
        and #$0F
        ora #'0'
        jmp put

; PrintDec value (a0/a1), digits (a2, 1-5): the word in decimal, padded
; with zeros to that many digits (5: every word fits).
cl_print_dec:
        ldx #0                  ; digits from the ten thousands down
@digit: ldy #0
@sub:   lda cl_a0
        cmp pow_lo,x
        lda cl_a1
        sbc pow_hi,x
        bcc @done
        sta cl_a1
        lda cl_a0
        sbc pow_lo,x
        sta cl_a0
        iny
        bra @sub
@done:  tya
        ora #'0'
        sta txt_dec,x
        inx
        cpx #5
        bne @digit
        sec                     ; print the last `digits`
        lda #5
        sbc cl_a2
        tax
        lda #CL_IDX_TXT
        sta IDXA_SELECT
        lda #CL_IDX_TXTA
        sta IDXB_SELECT
:       lda txt_dec,x
        jsr put
        inx
        cpx #5
        bne :-
        clc
        rts
