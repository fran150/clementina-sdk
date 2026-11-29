; Small things every game needs: clearing BSS, random numbers, newly
; pressed buttons, and palette colors written or rotated while running.
.setcpu "65C02"
.include "cl_internal.inc"

.segment "BSS"
rnd_seed:       .res 2
pad_held:       .res 4      ; per player, what ReadPadPressed last saw
cl_pad_pressed: .res 1      ; ReadPadPressed's newly pressed bits
pal_buf:        .res 16

.segment "CODE"

; Random: A = the next pseudo-random byte (16-bit xorshift). Keeps X, Y.
cl_random:
        lda rnd_seed
        ora rnd_seed+1
        bne :+
        lda #$E1                ; never seeded: any nonzero start
        sta rnd_seed
        lda #$AC
        sta rnd_seed+1
:       lda rnd_seed+1
        lsr a
        lda rnd_seed
        ror a
        eor rnd_seed+1
        sta rnd_seed+1
        ror a
        eor rnd_seed
        sta rnd_seed
        eor rnd_seed+1
        sta rnd_seed+1
        rts

; SeedRandom value (A/X): sets the generator's state; 0 picks a fixed seed.
cl_seed_random:
        sta rnd_seed
        stx rnd_seed+1
        rts

; ReadPadPressed player (X): A = the CL_PAD_* bits held, like ReadPad, and
; cl_pad_pressed = those that weren't held at this player's last call.
cl_read_pad_pressed:
        phx
        jsr cl_read_pad
        plx
        pha
        eor pad_held,x          ; changed, and held now
        sta cl_t0
        pla
        sta pad_held,x
        and cl_t0
        sta cl_pad_pressed
        lda pad_held,x
        clc
        rts

; SetColors bank (a0), first color (a1), count (a2, 1-8), colors (a3/a4):
; copies RGB565 words from CPU memory into palette RAM.
cl_set_colors:
        jsr pal_at
        jsr seek_write
        ldy #0
:       lda (cl_a3),y
        sta IDXB_PORT
        iny
        cpy cl_t0
        bne :-
        clc
        rts

; CycleColors bank (a0), first color (a1), count (a2, 2-8): rotates the
; colors one place: the last becomes the first, each other moves up one.
cl_cycle_colors:
        jsr pal_at
        ldx #cl_to              ; read them
        lda #(1 << IDX_FLAG_R_STP_ENA)
        jsr cl_seek_a
        ldy #0
:       lda IDXA_PORT
        sta pal_buf,y
        iny
        cpy cl_t0
        bne :-
        jsr seek_write
        ldy cl_t0               ; the last color first
        lda pal_buf-2,y
        sta IDXB_PORT
        lda pal_buf-1,y
        sta IDXB_PORT
        dey
        dey
        sty cl_t1
        ldy #0
:       cpy cl_t1
        beq :+
        lda pal_buf,y
        sta IDXB_PORT
        iny
        bra :-
:       clc
        rts

; cl_to = palette RAM + bank * 16 + first * 2; cl_t0 = count * 2 bytes.
pal_at: lda cl_a0
        asl a
        asl a
        asl a
        asl a
        sta cl_to
        lda cl_a1
        asl a
        clc
        adc cl_to
        adc #<MIA_VIDEO_PALETTE_OFFSET
        sta cl_to
        lda #>MIA_VIDEO_PALETTE_OFFSET
        adc #0
        sta cl_to+1
        lda #^MIA_VIDEO_PALETTE_OFFSET
        sta cl_to+2
        lda cl_a2
        asl a
        sta cl_t0
        rts

seek_write:
        ldx #cl_to
        lda #(1 << IDX_FLAG_W_STP_ENA)
        jmp cl_seek_b

; ClearBss: zeroes the program's BSS segment, the library's included. Call
; it first: BLOAD leaves BSS as it found it. Needs `define = yes` on BSS in
; the linker configuration, as the starter's link.cfg has.
.import __BSS_RUN__, __BSS_SIZE__
cl_clear_bss:
        lda #<__BSS_RUN__
        sta cl_ptr
        lda #>__BSS_RUN__
        sta cl_ptr+1
        ldx #>__BSS_SIZE__
        lda #0
        tay
@pages: cpx #0
        beq @tail
:       sta (cl_ptr),y
        iny
        bne :-
        inc cl_ptr+1
        dex
        bra @pages
@tail:  cpy #<__BSS_SIZE__
        beq @done
        sta (cl_ptr),y
        iny
        bra @tail
@done:  rts
