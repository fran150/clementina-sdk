; The sprite stream: each frame's sprites written into OAM in order, from the
; shape and animation tables the build puts in CPU memory (assets.s). One
; seek per frame, no record numbers to manage, and records the last frame
; used but this one doesn't are hidden at the end.
;
;   SpritesBegin            ; once a frame
;   PutShape SHAPE_COIN, cx, cy
;   PutAnim  hero           ; an actor: its animation's current frame
;   SpritesEnd
;
; Shape table: sprite count, then per sprite tile, dx, dy (signed bytes from
; the origin) and the attribute byte in the sprite layout; then a hitbox
; count and per box x, y (signed), width, height and its type bits.
; Animation table: frame count, then per frame the shape table's address,
; ticks, dx, dy (signed) and flags (bit 0 flip X, bit 1 flip Y).
.setcpu "65C02"
.include "cl_internal.inc"

CL_IDX_SPR = $42            ; the stream's own index descriptor, on window B

.segment "BSS"
spr_first: .res 1           ; the record the stream started at
spr_n:     .res 1           ; the next record
spr_prev:  .res 1           ; where the last frame's stream ended
spr_count: .res 1           ; the sprite count last set, 0 before the first

.segment "CODE"

; SpritesBegin first (A): points the stream at OAM record `first`.
cl_sprites_begin:
        sta spr_first
        sta spr_n
        sta cl_prod             ; cl_prod = OAM + first * 5
        stz cl_prod+1
        asl a
        rol cl_prod+1
        asl a
        rol cl_prod+1
        clc
        adc cl_prod
        sta cl_prod
        lda cl_prod+1
        adc #0
        sta cl_prod+1
        clc
        lda cl_prod
        adc #<MIA_VIDEO_OAM_OFFSET
        tax
        lda cl_prod+1
        adc #>MIA_VIDEO_OAM_OFFSET
        tay
        lda #0
        adc #^MIA_VIDEO_OAM_OFFSET
        jsr cl_wait
        pha
        lda #CL_IDX_SPR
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
        pla
        sta CFG_PORT
        lda #CFG_IDXB_ADDR_M
        sta CFG_SELECT
        sty CFG_PORT
        lda #CFG_IDXB_ADDR_L
        sta CFG_SELECT
        stx CFG_PORT
        clc
        rts

; SpritesEnd: hides the records the last frame used beyond this one's, and
; sets the sprite count the renderer scans. A = the records this frame used.
cl_sprites_end:
        lda #CL_IDX_SPR
        sta IDXB_SELECT
        lda spr_n
        sta cl_t0               ; where this frame ends
        cmp spr_first           ; nothing drawn: one hidden record keeps the
        bne @hide               ; renderer from showing the last frame's
        jsr hidden
@hide:  lda spr_n
        cmp spr_prev
        bcs @count
        jsr hidden
        bra @hide
@count: lda cl_t0
        sta spr_prev
        lda spr_n               ; the renderer scans records 0 to spr_n - 1
        cmp spr_count
        beq @done
        sta spr_count
        dec a
        pha
        lda #<MIA_VIDEO_OAM_LAST_INDEX_OFFSET
        sta cl_to
        lda #>MIA_VIDEO_OAM_LAST_INDEX_OFFSET
        sta cl_to+1
        lda #^MIA_VIDEO_OAM_LAST_INDEX_OFFSET
        sta cl_to+2
        pla
        jsr cl_poke
@done:  lda cl_t0
        sec
        sbc spr_first
        clc
        rts

; One hidden record at the stream's position.
hidden: stz IDXB_PORT
        stz IDXB_PORT
        stz IDXB_PORT
        stz IDXB_PORT
        lda #MIA_VIDEO_SPRITE_EXT_DISABLE
        sta IDXB_PORT
        inc spr_n
        rts

; PutShape shape table (a0/a1), x (a2/a3), y (a4/a5), flips (a6: bit 0 X,
; bit 1 Y), palette (a7: bit 7 set replaces each sprite's palette with bits
; 0-3). Appends the shape's sprites; a sprite fully off screen is written
; hidden. Carry set, with CL_ERR_RANGE, if the stream has no room left.
cl_put_shape:
        lda #CL_IDX_SPR
        sta IDXB_SELECT
        lda (cl_a0)
        bne :+
        clc
        rts
:       sta cl_t3               ; sprites left
        clc
        adc spr_n
        bcc :+
        lda #CL_ERR_RANGE
        jmp cl_fail
:       sta spr_n
        ; flip X: dx becomes -dx - 8 = (dx eor $FF) - 7, and each sprite's own flip turns over
        stz cl_t4               ; eor for dx
        stz cl_t0               ; then add
        stz cl_t5               ; eor for dy
        stz cl_t1
        stz cl_mul              ; eor for the attribute
        lda cl_a6
        lsr a
        bcc :+
        dec cl_t4
        ldx #$F9
        stx cl_t0
        ldx #%00100000
        stx cl_mul
:       lsr a
        bcc :+
        dec cl_t5
        ldx #$F9
        stx cl_t1
        lda cl_mul
        ora #%01000000
        sta cl_mul
:       ldy #1
@sprite:
        lda (cl_a0),y           ; tile
        sta IDXB_PORT
        iny
        lda (cl_a0),y           ; x = x + dx
        eor cl_t4
        clc
        adc cl_t0
        ldx #0
        cmp #$80
        bcc :+
        dex
:       clc
        adc cl_a2
        sta IDXB_PORT
        sta cl_prod             ; x low
        txa
        adc cl_a3
        sta cl_prod+1           ; x high
        iny
        lda (cl_a0),y           ; y = y + dy
        eor cl_t5
        clc
        adc cl_t1
        ldx #0
        cmp #$80
        bcc :+
        dex
:       clc
        adc cl_a4
        sta IDXB_PORT
        sta cl_prod+2           ; y low
        txa
        adc cl_a5
        sta cl_mul+1            ; y high
        iny
        lda (cl_a0),y           ; attribute
        eor cl_mul
        bit cl_a7
        bpl :+
        and #$F0
        ora cl_a7
        and #$7F
:       sta IDXB_PORT
        iny
        ; ext: X bits 8-9, Y bit 8; disabled unless -8 < x < 320 and -8 < y < 200
        lda cl_mul+1
        and #1
        asl a
        asl a
        sta cl_mul+2
        lda cl_prod+1
        and #3
        ora cl_mul+2
        tax
        lda cl_prod+1
        beq @xok
        cmp #1
        bne @xneg
        lda cl_prod
        cmp #<320
        bcs @hide
        bra @xok
@xneg:  cmp #$FF
        bne @hide
        lda cl_prod
        cmp #$F9
        bcc @hide
@xok:   lda cl_mul+1
        beq @ytop
        cmp #$FF
        bne @hide
        lda cl_prod+2
        cmp #$F9
        bcs @show
        bra @hide
@ytop:  lda cl_prod+2
        cmp #200
        bcc @show
@hide:  txa
        ora #MIA_VIDEO_SPRITE_EXT_DISABLE
        tax
@show:  stx IDXB_PORT
        dec cl_t3
        jne @sprite
        clc
        rts

; ---------------------------------------------------------------------------
; Actors: a playing animation and where it is. The game allocates
; CL_ACTOR_SIZE bytes for each and may write the X, Y, FLAGS and PAL fields.
; ---------------------------------------------------------------------------

; PlayAnim actor (a0/a1), animation table (a2/a3): starts the animation
; unless the actor already plays it.
cl_play_anim:
        ldy #CL_ACT_ANIM
        lda (cl_a0),y
        cmp cl_a2
        bne cl_start_anim
        iny
        lda (cl_a0),y
        cmp cl_a3
        bne cl_start_anim
        clc
        rts
; StartAnim actor (a0/a1), animation table (a2/a3): from its first frame.
cl_start_anim:
        ldy #CL_ACT_ANIM
        lda cl_a2
        sta (cl_a0),y
        iny
        lda cl_a3
        sta (cl_a0),y
        ldy #CL_ACT_FRAME
        lda #0
        sta (cl_a0),y
        ldy #3                  ; frame 0's ticks
        lda (cl_a2),y
        ldy #CL_ACT_TICKS
        sta (cl_a0),y
        clc
        rts

; TickAnim actor (a0/a1): one tick. A = CL_TICK_FRAME when a new frame
; shows, with CL_TICK_WRAP too when that is frame 0 again; 0 otherwise.
; An actor with no animation stays as it is.
cl_tick_anim:
        ldy #CL_ACT_ANIM+1
        lda (cl_a0),y
        beq @none
        sta cl_ptr+1
        dey
        lda (cl_a0),y
        sta cl_ptr
        ldy #CL_ACT_TICKS
        lda (cl_a0),y
        dec a
        sta (cl_a0),y
        bne @none
        ldy #CL_ACT_FRAME
        lda (cl_a0),y
        inc a
        cmp (cl_ptr)            ; past the last frame: back to the first
        ldx #CL_TICK_FRAME
        bcc :+
        lda #0
        ldx #(CL_TICK_FRAME | CL_TICK_WRAP)
:       sta (cl_a0),y
        jsr frame_entry         ; Y = the frame's offset in the table
        iny
        iny
        lda (cl_ptr),y
        ldy #CL_ACT_TICKS
        sta (cl_a0),y
        txa
        clc
        rts
@none:  lda #0
        clc
        rts

; A = frame number, cl_ptr = animation table: Y = the frame's offset.
frame_entry:
        sta cl_t2               ; 1 + frame * 6
        asl a
        clc
        adc cl_t2
        asl a
        inc a
        tay
        rts

; PutAnim actor (a0/a1): appends the current frame's shape at the actor's
; position, mirrored by the frame's flips and the actor's own.
cl_put_anim:
        jsr cl_actor_frame
        bcc :+
        clc                     ; nothing playing: nothing to draw
        rts
:       jmp cl_put_shape

; cl_actor_frame: from actor a0/a1, fills PutShape's arguments: a0/a1 the
; shape, a2-a5 the position, a6 flips, a7 palette. Carry set if the actor
; has no animation.
cl_actor_frame:
        ldy #CL_ACT_ANIM+1
        lda (cl_a0),y
        bne :+
        sec
        rts
:       sta cl_ptr+1
        dey
        lda (cl_a0),y
        sta cl_ptr
        ldy #CL_ACT_FLAGS
        lda (cl_a0),y
        and #3
        sta cl_t5               ; the actor's flips
        ldy #CL_ACT_PAL
        lda (cl_a0),y
        sta cl_a7
        ldy #CL_ACT_X
        lda (cl_a0),y
        sta cl_a2
        iny
        lda (cl_a0),y
        sta cl_a3
        iny
        lda (cl_a0),y
        sta cl_a4
        iny
        lda (cl_a0),y
        sta cl_a5
        ldy #CL_ACT_FRAME
        lda (cl_a0),y
        jsr frame_entry
        lda (cl_ptr),y          ; the shape table
        sta cl_a0
        iny
        lda (cl_ptr),y
        sta cl_a1
        iny
        iny
        lda cl_t5               ; the frame's offset turns with the actor
        lsr a
        lda (cl_ptr),y          ; dx
        bcc :+
        eor #$FF
        inc a
:       jsr add_a2
        iny
        lda cl_t5
        and #2
        cmp #2
        lda (cl_ptr),y          ; dy
        bcc :+
        eor #$FF
        inc a
:       jsr add_a4
        iny
        lda (cl_ptr),y          ; flips: the frame's, turned by the actor's
        and #3
        eor cl_t5
        sta cl_a6
        clc
        rts

; Adds signed A to the word at cl_a2 (add_a2) or cl_a4 (add_a4).
add_a2: ldx #0
        bra add
add_a4: ldx #2
add:    pha
        clc
        adc cl_a2,x
        sta cl_a2,x
        pla
        bpl :+
        lda #$FF
        bra :++
:       lda #0
:       adc cl_a3,x
        sta cl_a3,x
        rts

; ---------------------------------------------------------------------------
; Hitboxes
; ---------------------------------------------------------------------------

.segment "BSS"
box_n:  .res 1                  ; boxes collected for actor B
box_l:  .res 16                 ; their left, right, top and bottom edges,
box_r:  .res 16                 ; 16-bit: low bytes, then high bytes
box_t:  .res 16
box_b:  .res 16
box_k:  .res 8                  ; their types
hit_a:  .res 1
hit_b:  .res 1
.segment "CODE"

; ActorHits actor A (a0/a1), actor B (a2/a3): A = the types of A's boxes
; that touch one of B's, X = the types of B's boxes that touch one of A's.
; Both 0 when nothing touches. Uses each actor's current frame.
cl_actor_hits:
        stz hit_a
        stz hit_b
        lda cl_a0               ; B's boxes first, into the table
        pha
        lda cl_a1
        pha
        lda cl_a2
        sta cl_a0
        lda cl_a3
        sta cl_a1
        jsr box_setup
        bcs @nob
        ldx #0
@collect:
        lda cl_t3
        beq @nob
        cpx #8
        bcs @nob
        jsr box_next
        lda cl_loc
        sta box_l,x
        lda cl_loc+1
        sta box_l+8,x
        lda cl_to
        sta box_r,x
        lda cl_to+1
        sta box_r+8,x
        lda cl_len
        sta box_t,x
        lda cl_len+1
        sta box_t+8,x
        lda cl_prod
        sta box_b,x
        lda cl_prod+1
        sta box_b+8,x
        lda cl_t4
        sta box_k,x
        inx
        bra @collect
@nob:   stx box_n
        pla
        sta cl_a1
        pla
        sta cl_a0
        lda box_n
        beq @done
        jsr box_setup           ; now A's boxes, each against B's
        bcs @done
@each:  lda cl_t3
        beq @done
        jsr box_next
        ldx box_n
@pair:  dex
        bmi @each
        ; overlap: A.l < B.r, B.l < A.r, A.t < B.b, B.t < A.b
        lda cl_loc
        cmp box_r,x
        lda cl_loc+1
        sbc box_r+8,x
        bvc :+
        eor #$80
:       bpl @pair
        lda box_l,x
        cmp cl_to
        lda box_l+8,x
        sbc cl_to+1
        bvc :+
        eor #$80
:       bpl @pair
        lda cl_len
        cmp box_b,x
        lda cl_len+1
        sbc box_b+8,x
        bvc :+
        eor #$80
:       bpl @pair
        lda box_t,x
        cmp cl_prod
        lda box_t+8,x
        sbc cl_prod+1
        bvc :+
        eor #$80
:       bpl @pair
        lda hit_a
        ora cl_t4
        sta hit_a
        lda hit_b
        ora box_k,x
        sta hit_b
        bra @pair
@done:  lda hit_a
        ldx hit_b
        clc
        rts

; box_setup: actor a0/a1's current frame. cl_ptr = its first box, cl_t3 =
; its box count, a2-a5 its origin, a6 its flips. Carry set if none.
box_setup:
        jsr cl_actor_frame
        bcs @none
        lda (cl_a0)             ; skip the sprites: 1 + count * 4
        asl a
        asl a
        inc a
        clc
        adc cl_a0
        sta cl_ptr
        lda cl_a1
        adc #0
        sta cl_ptr+1
        lda (cl_ptr)
        beq @none
        sta cl_t3
        inc cl_ptr
        bne :+
        inc cl_ptr+1
:       clc
        rts
@none:  sec
        rts

; box_next: the box at cl_ptr, placed and mirrored: left in cl_loc, right
; (exclusive) in cl_to, top in cl_len, bottom in cl_prod (16-bit each),
; types in cl_t4. Moves cl_ptr on and counts cl_t3 down. Keeps X.
box_next:
        phx
        ldy #2
        lda (cl_ptr),y          ; width
        sta cl_t0
        ldy #0
        lda cl_a6
        lsr a
        lda (cl_ptr),y          ; x; mirrored: -x - width
        bcc :+
        eor #$FF
        sec
        sbc cl_t0
        clc
        adc #1
:       ldx #0
        cmp #$80
        bcc :+
        dex
:       clc
        adc cl_a2
        sta cl_loc
        txa
        adc cl_a3
        sta cl_loc+1
        clc
        lda cl_loc
        adc cl_t0
        sta cl_to
        lda cl_loc+1
        adc #0
        sta cl_to+1
        ldy #3
        lda (cl_ptr),y          ; height
        sta cl_t0
        ldy #1
        lda cl_a6
        and #2
        cmp #2
        lda (cl_ptr),y          ; y; mirrored: -y - height
        bcc :+
        eor #$FF
        sec
        sbc cl_t0
        clc
        adc #1
:       ldx #0
        cmp #$80
        bcc :+
        dex
:       clc
        adc cl_a4
        sta cl_len
        txa
        adc cl_a5
        sta cl_len+1
        clc
        lda cl_len
        adc cl_t0
        sta cl_prod
        lda cl_len+1
        adc #0
        sta cl_prod+1
        ldy #4
        lda (cl_ptr),y
        sta cl_t4
        clc
        lda cl_ptr
        adc #5
        sta cl_ptr
        bcc :+
        inc cl_ptr+1
:       dec cl_t3
        plx
        rts

; ActorBox actor (a0/a1), box number (X): its placed edges, as box_next
; leaves them (left cl_loc, right cl_to, top cl_len, bottom cl_prod; types
; cl_t4). Carry set if the actor has no such box.
cl_actor_box:
        phx
        jsr box_setup
        plx
        bcs @no
        cpx cl_t3
        bcs @no
@skip:  dex
        bmi @this
        clc                     ; 5 bytes a box
        lda cl_ptr
        adc #5
        sta cl_ptr
        bcc @skip
        inc cl_ptr+1
        bra @skip
@this:  jsr box_next
        clc
        rts
@no:    sec
        rts
