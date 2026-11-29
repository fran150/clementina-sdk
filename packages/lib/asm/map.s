; Maps: a background bigger than the screen, scrolled in any direction by a
; camera, with the collision grid, objects and regions the build makes from
; its layers.
;
; The camera uses viewport mode 5, an 80 x 50 cell plane that wraps. It keeps
; the cells under the screen drawn: as it moves it copies the new columns
; and rows from the map in MIA RAM into the plane by DMA, and sets the
; scroll. The map must be loaded whole, into MIA RAM.
;
; Background descriptor fields the build adds after the window:
;   CL_D_GRID    the collision grid's row table, or 0: one address per row,
;                then the grid itself, one byte of hit type bits per cell
;   CL_D_OBJECTS the object table, or 0: count (word), the spawned bits'
;                address, then x, y (words), type and value per object,
;                ordered along the map's longer axis (CL_D_AXIS: 0 x, 1 y)
;   CL_D_REGIONS the region table, or 0: count, then x, y, w, h (words)
.setcpu "65C02"
.include "cl_internal.inc"

PLANE_COLS = 80
PLANE_ROWS = 50

.segment "BSS"
cam_map:  .res 2            ; the map's descriptor
cl_camera_x:    .res 2            ; the screen's top-left in map pixels
cl_camera_y:    .res 2
cam_min_x: .res 2           ; where the camera may go
cam_min_y: .res 2
cam_max_x: .res 2
cam_max_y: .res 2
map_w:    .res 2            ; the map in cells
map_h:    .res 2
map_tiles: .res 3           ; the map's tiles in MIA RAM
map_attrs: .res 3           ; and its attributes
cam_set:  .res 1            ; table set: tables 0-3 or 4-7
drawn:    .res 1            ; nonzero once the plane holds cells
dl:       .res 2            ; drawn cells: columns dl to dr - 1,
dr:       .res 2            ; rows dt to db - 1
dt:       .res 2
db:       .res 2
c0:       .res 2            ; cells the screen needs: c0 to c1 - 1,
c1:       .res 2            ; rows r0 to r1 - 1
r0:       .res 2
r1:       .res 2
run_mc:   .res 2            ; a run being copied: its first map cell,
run_mr:   .res 2
run_n:    .res 1            ; its length,
run_table: .res 1           ; and where it goes in the plane
run_tc:   .res 1
run_tr:   .res 1
run_kind: .res 1            ; 1: a column, 0: a row
left:     .res 2
off:      .res 3            ; the run's offset in the map
roff:     .res 3            ; a row's offset in the map
dst:      .res 2            ; and in the tables
tmp:      .res 4

.segment "RODATA"
row40_lo: .repeat 25, i
        .lobytes i * 40
        .endrepeat
row40_hi: .repeat 25, i
        .hibytes i * 40
        .endrepeat
table_lo: .lobytes 0, 1000, 2000, 3000, 4000, 5000, 6000, 7000
table_hi: .hibytes 0, 1000, 2000, 3000, 4000, 5000, 6000, 7000

.segment "CODE"

; ---------------------------------------------------------------------------
; The camera
; ---------------------------------------------------------------------------

; CameraInit map (a0/a1), x (a2/a3), y (a4/a5), table set (a6): shows the
; map with the screen's top-left at (x, y), clamped to the map. The camera
; may go anywhere on the map until CameraBounds or CameraRegion says
; otherwise. Carry set, with CL_ERR_NOT_LOADED or CL_ERR_LOCATION, if the
; map isn't whole in MIA RAM.
cl_camera_init:
        lda cl_a0
        sta cam_map
        sta cl_desc
        lda cl_a1
        sta cam_map+1
        sta cl_desc+1
        lda cl_a6
        and #1
        sta cam_set
        stz drawn
        ldy #CL_D_WIDTH
        lda (cl_desc),y
        sta map_w
        sta cl_mul
        iny
        lda (cl_desc),y
        sta map_w+1
        sta cl_mul+1
        iny
        lda (cl_desc),y
        sta map_h
        iny
        lda (cl_desc),y
        sta map_h+1
        ldy #CL_D_LOC+2         ; whole and in MIA RAM
        lda (cl_desc),y
        cmp #$FF
        bne :+
        lda #CL_ERR_NOT_LOADED
        jmp cl_fail
:       cmp #$04
        bcc :+
        lda #CL_ERR_LOCATION
        jmp cl_fail
:       sta map_tiles+2
        dey
        lda (cl_desc),y
        sta map_tiles+1
        dey
        lda (cl_desc),y
        sta map_tiles
        lda map_h               ; attributes: after w x h tile bytes
        ldx map_h+1
        jsr cl_mul16
        clc
        lda map_tiles
        adc cl_prod
        sta map_attrs
        lda map_tiles+1
        adc cl_prod+1
        sta map_attrs+1
        lda map_tiles+2
        adc cl_prod+2
        sta map_attrs+2
        ; bounds: the whole map
        stz cam_min_x
        stz cam_min_x+1
        stz cam_min_y
        stz cam_min_y+1
        lda map_w               ; max x = w * 8 - 320, at least 0
        sta tmp
        lda map_w+1
        sta tmp+1
        ldx #<320
        ldy #>320
        jsr extent
        sta cam_max_x
        stx cam_max_x+1
        lda map_h
        sta tmp
        lda map_h+1
        sta tmp+1
        ldx #200
        ldy #0
        jsr extent
        sta cam_max_y
        stx cam_max_y+1
        lda #<MIA_VIDEO_BG_VIEWPORT_MODE_OFFSET
        jsr render_reg
        lda #5
        jsr cl_poke
        lda #<MIA_VIDEO_BG_ACTIVE_SET_OFFSET
        jsr render_reg
        lda cam_set
        jsr cl_poke
        jmp cl_camera_set

; A/X = cells in tmp * 8 minus the screen's X/Y pixels, at least 0.
extent: stx tmp+2
        sty tmp+3
        asl tmp
        rol tmp+1
        asl tmp
        rol tmp+1
        asl tmp
        rol tmp+1
        sec
        lda tmp
        sbc tmp+2
        pha
        lda tmp+1
        sbc tmp+3
        tax
        pla
        bcs :+
        lda #0
        tax
:       rts

; cl_to = render control register A.
render_reg:
        sta cl_to
        stz cl_to+1
        stz cl_to+2
        rts

; CameraBounds left (a0/a1), top (a2/a3), right (a4/a5), bottom (a6/a7):
; the camera's top-left stays within these map pixels from now on.
cl_camera_bounds:
        ldx #7
:       lda cl_a0,x
        sta cam_min_x,x
        dex
        bpl :-
        ; cam_min_x, cam_min_y, cam_max_x, cam_max_y are in that order
        rts

; CameraRegion region (A): bounds the camera to a region of the camera's
; map: its left and top, to its right and bottom less the screen.
cl_camera_region:
        jsr region_ptr
        bcc :+
        rts
:       ldy #0
:       lda (cl_ptr),y          ; left, top
        sta cam_min_x,y
        iny
        cpy #4
        bne :-
        ldy #0
        clc
        lda (cl_ptr),y          ; right: x + w - 320, at least x
        ldy #4
        adc (cl_ptr),y
        sta tmp
        ldy #1
        lda (cl_ptr),y
        ldy #5
        adc (cl_ptr),y
        sta tmp+1
        sec
        lda tmp
        sbc #<320
        sta tmp
        lda tmp+1
        sbc #>320
        sta tmp+1
        lda tmp
        ldx tmp+1
        ldy #0
        jsr at_least
        sta cam_max_x
        stx cam_max_x+1
        ldy #2
        clc
        lda (cl_ptr),y          ; bottom: y + h - 200, at least y
        ldy #6
        adc (cl_ptr),y
        sta tmp
        ldy #3
        lda (cl_ptr),y
        ldy #7
        adc (cl_ptr),y
        sta tmp+1
        sec
        lda tmp
        sbc #200
        sta tmp
        lda tmp+1
        sbc #0
        tax
        lda tmp
        ldy #2
        jsr at_least
        sta cam_max_y
        stx cam_max_y+1
        clc
        rts

; A/X = the larger, as signed words, of A/X and the word at (cl_ptr),y.
at_least:
        sta tmp+2
        stx tmp+3
        cmp (cl_ptr),y
        iny
        txa
        sbc (cl_ptr),y
        bvc :+
        eor #$80
:       bpl :+
        lda (cl_ptr),y
        tax
        dey
        lda (cl_ptr),y
        rts
:       lda tmp+2
        ldx tmp+3
        rts

; cl_ptr = region A of the camera's map. Carry set if there is no such region.
region_ptr:
        pha
        lda cam_map
        sta cl_desc
        lda cam_map+1
        sta cl_desc+1
        pla
        jmp cl_region_ptr

; cl_region_ptr: cl_ptr = region A of the map at cl_desc.
cl_region_ptr:
        sta tmp
        ldy #CL_D_REGIONS
        lda (cl_desc),y
        sta cl_ptr
        iny
        lda (cl_desc),y
        sta cl_ptr+1
        ora cl_ptr
        beq @none
        lda tmp
        cmp (cl_ptr)
        bcs @none
        asl a                   ; 1 + region * 8
        asl a
        asl a
        sec
        adc cl_ptr
        sta cl_ptr
        bcc :+
        inc cl_ptr+1
:       clc
        rts
@none:  lda #CL_ERR_ARGUMENT
        jmp cl_fail

; CameraSet x (a2/a3), y (a4/a5): moves the screen's top-left to (x, y),
; clamped to the bounds, draws whatever came into view and sets the scroll.
; The final position is in cl_camera_x/cl_camera_y (CameraX/CameraY read it).
cl_camera_set:
        ldx #0                  ; x, then y
@clamp: lda cl_a2,x
        cmp cam_min_x,x
        lda cl_a3,x
        sbc cam_min_x+1,x
        bvc :+
        eor #$80
:       bpl :+
        lda cam_min_x,x
        sta cl_a2,x
        lda cam_min_x+1,x
        sta cl_a3,x
:       lda cam_max_x,x
        cmp cl_a2,x
        lda cam_max_x+1,x
        sbc cl_a3,x
        bvc :+
        eor #$80
:       bpl :+
        lda cam_max_x,x
        sta cl_a2,x
        lda cam_max_x+1,x
        sta cl_a3,x
:       lda cl_a2,x
        sta cl_camera_x,x
        lda cl_a3,x
        sta cl_camera_x+1,x
        inx
        inx
        cpx #4
        bne @clamp
        ; the cells the screen needs: c0 = x / 8, c1 = min(c0 + 41, w)
        lda cl_camera_x
        sta c0
        lda cl_camera_x+1
        lsr a
        ror c0
        lsr a
        ror c0
        lsr a
        ror c0
        sta c0+1
        lda cl_camera_y
        sta r0
        lda cl_camera_y+1
        lsr a
        ror r0
        lsr a
        ror r0
        lsr a
        ror r0
        sta r0+1
        ldx #0
        lda #41
        jsr need
        ldx #4
        lda #26
        jsr need
        lda drawn
        beq @full
        ; a jump of a screen or more: draw it all again
        sec
        lda c0
        sbc dl
        tax
        lda c0+1
        sbc dl+1
        jsr far
        bcs @full
        sec
        lda r0
        sbc dt
        tax
        lda r0+1
        sbc dt+1
        jsr far
        bcs @full
@cols_left:
        lda c0                  ; while dl > c0: draw column dl - 1
        cmp dl
        lda c0+1
        sbc dl+1
        bcs @cols_right
        lda dl
        bne :+
        dec dl+1
:       dec dl
        lda dl
        ldx dl+1
        jsr draw_column
        bra @cols_left
@cols_right:
        lda dr                  ; while dr < c1: draw column dr
        cmp c1
        lda dr+1
        sbc c1+1
        bcs @cols_done
        lda dr
        ldx dr+1
        jsr draw_column
        inc dr
        bne @cols_right
        inc dr+1
        bra @cols_right
@cols_done:
        ldx #3
:       lda c0,x                ; dl, dr = c0, c1
        sta dl,x
        dex
        bpl :-
        bra @rows
@full:  ldx #3
:       lda c0,x
        sta dl,x
        dex
        bpl :-
        lda r0
        sta dt
        sta db
        lda r0+1
        sta dt+1
        sta db+1
        lda #1
        sta drawn
@rows:
@rows_up:
        lda r0                  ; while dt > r0: draw row dt - 1
        cmp dt
        lda r0+1
        sbc dt+1
        bcs @rows_down
        lda dt
        bne :+
        dec dt+1
:       dec dt
        lda dt
        ldx dt+1
        jsr draw_row
        bra @rows_up
@rows_down:
        lda db                  ; while db < r1: draw row db
        cmp r1
        lda db+1
        sbc r1+1
        bcs @rows_done
        lda db
        ldx db+1
        jsr draw_row
        inc db
        bne @rows_down
        inc db+1
        bra @rows_down
@rows_done:
        ldx #3
:       lda r0,x
        sta dt,x
        dex
        bpl :-
        ; scroll: x mod 640, y mod 400
        lda #<640
        sta tmp
        lda #>640
        sta tmp+1
        lda cl_camera_x
        ldx cl_camera_x+1
        jsr mod_word
        sta cl_a0
        stx cl_a1
        lda cl_camera_y
        ldx cl_camera_y+1
        ldy #<400
        sty tmp
        ldy #>400
        sty tmp+1
        jsr mod_word
        sta cl_a2
        stx cl_a3
        jsr cl_set_scroll
        clc
        rts

; c1 (X = 0) or r1 (X = 4) = min(c0 or r0 + A, map width or height).
need:   clc
        adc c0,x
        sta c1,x
        lda c0+1,x
        adc #0
        sta c1+1,x
        txa                     ; X = 0: map_w; X = 4: map_h
        lsr a
        tay
        lda c1,x
        cmp map_w,y
        lda c1+1,x
        sbc map_w+1,y
        bcc :+
        lda map_w,y
        sta c1,x
        lda map_w+1,y
        sta c1+1,x
:       rts

; Carry set if the signed word X (low) / A (high) is 25 or more away from 0.
far:    cmp #0
        beq @pos
        cmp #$FF
        bne @far
        cpx #($100 - 24)
        bcc @far
        clc
        rts
@pos:   cpx #25
        rts
@far:   sec
        rts

; A/X = A/X mod tmp/tmp+1 (both unsigned words). Uses tmp+2, tmp+3.
mod_word:
        sta tmp+2
        stx tmp+3
@loop:  lda tmp+2
        cmp tmp
        lda tmp+3
        sbc tmp+1
        bcc @done
        sta tmp+3
        lda tmp+2
        sbc tmp
        sta tmp+2
        bra @loop
@done:  lda tmp+2
        ldx tmp+3
        rts

; A = A/X mod Y (Y from 1 to 255): the remainder of a 16-bit division.
mod_byte:
        sta tmp
        stx tmp+1
        sty tmp+2
        lda #0
        ldx #16
@bit:   asl tmp
        rol tmp+1
        rol a
        bcs @sub
        cmp tmp+2
        bcc @next
@sub:   sbc tmp+2
@next:  dex
        bne @bit
        rts

; ---------------------------------------------------------------------------
; Copying cells into the plane
; ---------------------------------------------------------------------------

; draw_column: map column A/X, rows dt to db - 1, into the plane.
draw_column:
        sta run_mc
        stx run_mc+1
        ldy #PLANE_COLS
        jsr mod_byte
        cmp #40
        ldx #0
        bcc :+
        sbc #40
        ldx #1
:       sta run_tc
        stx tmp+3               ; table column half
        lda dt
        sta run_mr
        lda dt+1
        sta run_mr+1
        sec
        lda db
        sbc dt
        sta left
        lda db+1
        sbc dt+1
        sta left+1
@run:   lda left
        ora left+1
        jeq @done
        lda run_mr
        ldx run_mr+1
        ldy #PLANE_ROWS
        jsr mod_byte
        ldx #0
        cmp #25
        bcc :+
        sbc #25
        ldx #2
:       sta run_tr
        txa
        ora tmp+3
        sta run_table
        sec                     ; n = min(left, 25 - tr)
        lda #25
        sbc run_tr
        sta run_n
        lda left+1
        bne :+
        lda left
        cmp run_n
        bcs :+
        sta run_n
:       lda map_w               ; off = mr * w + mc
        sta cl_mul
        lda map_w+1
        sta cl_mul+1
        lda run_mr
        ldx run_mr+1
        jsr cl_mul16
        clc
        lda cl_prod
        adc run_mc
        sta off
        lda cl_prod+1
        adc run_mc+1
        sta off+1
        lda cl_prod+2
        adc #0
        sta off+2
        lda #1                  ; rows of one cell, the map's width apart
        jsr copy_run
        clc
        lda run_mr
        adc run_n
        sta run_mr
        bcc :+
        inc run_mr+1
:       sec
        lda left
        sbc run_n
        sta left
        jcs @run
        dec left+1
        jmp @run
@done:  rts

; draw_row: map row A/X, columns dl to dr - 1, into the plane.
draw_row:
        sta run_mr
        stx run_mr+1
        ldy map_w               ; the row's offset in the map, once
        sty cl_mul
        ldy map_w+1
        sty cl_mul+1
        jsr cl_mul16
        lda cl_prod
        sta roff
        lda cl_prod+1
        sta roff+1
        lda cl_prod+2
        sta roff+2
        lda run_mr
        ldx run_mr+1
        ldy #PLANE_ROWS
        jsr mod_byte
        ldx #0
        cmp #25
        bcc :+
        sbc #25
        ldx #2
:       sta run_tr
        stx tmp+3               ; table row half
        lda dl
        sta run_mc
        lda dl+1
        sta run_mc+1
        sec
        lda dr
        sbc dl
        sta left
        lda dr+1
        sbc dl+1
        sta left+1
@run:   lda left
        ora left+1
        jeq @done
        lda run_mc
        ldx run_mc+1
        ldy #PLANE_COLS
        jsr mod_byte
        ldx #0
        cmp #40
        bcc :+
        sbc #40
        ldx #1
:       sta run_tc
        txa
        ora tmp+3
        sta run_table
        sec                     ; n = min(left, 40 - tc)
        lda #40
        sbc run_tc
        sta run_n
        lda left+1
        bne :+
        lda left
        cmp run_n
        bcs :+
        sta run_n
:       clc                     ; off = the row's offset + mc
        lda roff
        adc run_mc
        sta off
        lda roff+1
        adc run_mc+1
        sta off+1
        lda roff+2
        adc #0
        sta off+2
        lda #0                  ; one row of n cells
        jsr copy_run
        clc
        lda run_mc
        adc run_n
        sta run_mc
        bcc :+
        inc run_mc+1
:       sec
        lda left
        sbc run_n
        sta left
        jcs @run
        dec left+1
        jmp @run
@done:  rts

; copy_run: the run's tiles and attributes into the plane. A = 1: run_n
; rows of one cell (a column); A = 0: one row of run_n cells.
copy_run:
        sta run_kind
        ldy run_tr              ; dst = table base + tr * 40 + tc
        lda run_table
        ldx cam_set
        beq :+
        ora #4
:       tax
        clc
        lda row40_lo,y
        adc table_lo,x
        sta dst
        lda row40_hi,y
        adc table_hi,x
        sta dst+1
        clc
        lda dst
        adc run_tc
        sta dst
        bcc :+
        inc dst+1
:       clc                     ; the tiles
        lda map_tiles
        adc off
        sta cl_loc
        lda map_tiles+1
        adc off+1
        sta cl_loc+1
        lda map_tiles+2
        adc off+2
        sta cl_loc+2
        clc
        lda dst
        adc #<MIA_VIDEO_BG_NT_OFFSET
        sta cl_to
        lda dst+1
        adc #>MIA_VIDEO_BG_NT_OFFSET
        sta cl_to+1
        lda #^MIA_VIDEO_BG_NT_OFFSET
        adc #0
        sta cl_to+2
        jsr one_copy
        clc                     ; the attributes
        lda map_attrs
        adc off
        sta cl_loc
        lda map_attrs+1
        adc off+1
        sta cl_loc+1
        lda map_attrs+2
        adc off+2
        sta cl_loc+2
        clc
        lda dst
        adc #<MIA_VIDEO_BG_ATTR_OFFSET
        sta cl_to
        lda dst+1
        adc #>MIA_VIDEO_BG_ATTR_OFFSET
        sta cl_to+1
        lda #^MIA_VIDEO_BG_ATTR_OFFSET
        adc #0
        sta cl_to+2
        ; fall into one_copy

; One COPY_RECT of the run, cl_loc to cl_to: a column or a row (run_kind).
one_copy:
        lda run_kind
        beq @row
        lda #1                  ; run_n rows of 1 byte: source stride w, destination 40
        sta cl_len
        stz cl_len+1
        lda map_w
        sta cl_t0
        lda map_w+1
        sta cl_t1
        lda #40
        sta cl_t2
        stz cl_t3
        lda run_n
        jmp cl_copy_rows
@row:   lda run_n               ; one row of run_n bytes
        sta cl_len
        stz cl_len+1
        stz cl_t0
        stz cl_t1
        stz cl_t2
        stz cl_t3
        lda #1
        jmp cl_copy_rows

; ---------------------------------------------------------------------------
; The collision grid
; ---------------------------------------------------------------------------

.segment "BSS"
q_map:  .res 2              ; the map a query reads
q_act:  .res 2              ; the actor ActorMapHits reads
q_x0:   .res 2              ; the cells a query covers
q_y0:   .res 2
q_x1:   .res 2
q_y1:   .res 2
q_bits: .res 1
q_box:  .res 1
.segment "CODE"

; MapProbe map (a0/a1), x (a2/a3), y (a4/a5): A = the hit type bits of the
; grid cell under that map pixel. Outside the map, or without a grid: 0,
; with carry set.
cl_map_probe:
        lda cl_a0
        sta q_map
        lda cl_a1
        sta q_map+1
        ldx #0                  ; cells: x / 8 and y / 8, signed
:       lda cl_a2,x
        sta q_x0,x
        lda cl_a3,x
        jsr div8
        sta q_x0+1,x
        inx
        inx
        cpx #4
        bne :-
        jsr cell_bits
        rts

; Arithmetic shift of the word at q_x0,x right by 3, high byte in A on entry.
div8:   cmp #$80
        ror a
        ror q_x0,x
        cmp #$80
        ror a
        ror q_x0,x
        cmp #$80
        ror a
        ror q_x0,x
        rts

; A = the grid byte for cell (q_x0, q_y0) of q_map. Carry set and A = 0
; outside the map or without a grid.
cell_bits:
        lda q_map
        sta cl_desc
        lda q_map+1
        sta cl_desc+1
        lda q_x0+1              ; inside: 0 <= cell < width, height
        bmi @out
        lda q_y0+1
        bmi @out
        ldy #CL_D_WIDTH
        lda q_x0
        cmp (cl_desc),y
        iny
        lda q_x0+1
        sbc (cl_desc),y
        bcs @out
        iny
        lda q_y0
        cmp (cl_desc),y
        iny
        lda q_y0+1
        sbc (cl_desc),y
        bcs @out
        ldy #CL_D_GRID
        lda (cl_desc),y
        sta cl_ptr
        iny
        lda (cl_desc),y
        sta cl_ptr+1
        ora cl_ptr
        beq @out
        clc                     ; the row table follows the 4-byte header
        lda cl_ptr
        adc #4
        sta cl_ptr
        bcc :+
        inc cl_ptr+1
:       lda q_y0                ; the row's address: row table + y * 2
        asl a
        tay
        lda q_y0+1
        rol a
        clc
        adc cl_ptr+1
        sta cl_ptr+1
        lda (cl_ptr),y
        sta cl_cpu
        iny
        lda (cl_ptr),y
        sta cl_cpu+1
        clc
        lda cl_cpu
        adc q_x0
        sta cl_cpu
        lda cl_cpu+1
        adc q_x0+1
        sta cl_cpu+1
        lda (cl_cpu)
        clc
        rts
@out:   lda #0
        sec
        rts

; MapHits map (a0/a1), x (a2/a3), y (a4/a5), width (a6), height (a7): A =
; the hit type bits of every grid cell the rectangle of pixels touches.
cl_map_hits:
        lda cl_a0
        sta q_map
        lda cl_a1
        sta q_map+1
        lda cl_a6               ; right and bottom: x + w - 1, y + h - 1
        dec a
        clc
        adc cl_a2
        sta q_x1
        lda cl_a3
        adc #0
        sta q_x1+1
        lda cl_a7
        dec a
        clc
        adc cl_a4
        sta q_y1
        lda cl_a5
        adc #0
        sta q_y1+1
        ldx #0
:       lda cl_a2,x
        sta q_x0,x
        lda cl_a3,x
        jsr div8
        sta q_x0+1,x
        inx
        inx
        cpx #4
        bne :-
        ; fall into rect_bits

; A = the bits of cells q_x0..q_x1 (pixels, inclusive, converted here) by
; q_y0..q_y1. The left and top are already cells.
rect_bits:
        lda q_x1+1
        ldx #4
        jsr div8
        sta q_x1+1
        lda q_y1+1
        ldx #6
        jsr div8
        sta q_y1+1
        stz q_bits
        lda q_x0                ; walk the rows, then the columns of each
        pha
        lda q_x0+1
        pha
@row:   pla
        sta q_x0+1
        pla
        sta q_x0
        pha
        lda q_x0+1
        pha
@col:   jsr cell_bits
        ora q_bits
        sta q_bits
        lda q_x0                ; next column while x0 <= x1
        cmp q_x1
        lda q_x0+1
        sbc q_x1+1
        bvc :+
        eor #$80
:       bpl @next_row
        inc q_x0
        bne @col
        inc q_x0+1
        bra @col
@next_row:
        lda q_y0
        cmp q_y1
        lda q_y0+1
        sbc q_y1+1
        bvc :+
        eor #$80
:       bpl @done
        inc q_y0
        bne @row
        inc q_y0+1
        bra @row
@done:  pla
        pla
        lda q_bits
        clc
        rts

; ActorMapHits actor (a0/a1), map (a2/a3): A = the hit type bits of every
; grid cell under any of the actor's hitboxes.
cl_actor_map_hits:
        lda cl_a0
        sta q_act
        lda cl_a1
        sta q_act+1
        lda cl_a2
        sta q_map
        lda cl_a3
        sta q_map+1
        stz q_box
        lda #0
        pha                     ; the bits so far
@box:   lda q_act
        sta cl_a0
        lda q_act+1
        sta cl_a1
        ldx q_box
        jsr cl_actor_box
        bcs @done
        ; edges: left cl_loc, right cl_to (exclusive), top cl_len, bottom cl_prod (exclusive)
        lda cl_loc
        sta q_x0
        lda cl_loc+1
        jsr shift_x0
        lda cl_len
        sta q_y0
        lda cl_len+1
        jsr shift_y0
        sec
        lda cl_to
        sbc #1
        sta q_x1
        lda cl_to+1
        sbc #0
        sta q_x1+1
        sec
        lda cl_prod
        sbc #1
        sta q_y1
        lda cl_prod+1
        sbc #0
        sta q_y1+1
        jsr rect_bits
        sta q_bits
        pla
        ora q_bits
        pha
        inc q_box
        bra @box
@done:  pla
        clc
        rts

shift_x0:
        ldx #0
        jsr div8
        sta q_x0+1
        rts
shift_y0:
        ldx #2
        jsr div8
        sta q_y0+1
        rts

; MapReset map (a0/a1): the grid as the build made it, and every object
; may spawn again. Reload the map's file too (Load) to restore its cells.
cl_map_reset:
        lda cl_a0
        sta cl_desc
        lda cl_a1
        sta cl_desc+1
        ldy #CL_D_GRID
        lda (cl_desc),y
        sta cl_ptr
        iny
        lda (cl_desc),y
        sta cl_ptr+1
        ora cl_ptr
        beq @spawns
        ldy #0                  ; from: the copy as built; count; to: row 0
        lda (cl_ptr),y
        sta cl_cpu
        iny
        lda (cl_ptr),y
        sta cl_cpu+1
        iny
        lda (cl_ptr),y
        sta cl_t0
        iny
        lda (cl_ptr),y
        sta cl_t1
        iny
        lda (cl_ptr),y
        tax
        iny
        lda (cl_ptr),y
        sta cl_ptr+1
        stx cl_ptr
        ldy #0
@copy:  lda cl_t0
        ora cl_t1
        beq @spawns
        lda (cl_cpu),y
        sta (cl_ptr),y
        iny
        bne :+
        inc cl_cpu+1
        inc cl_ptr+1
:       lda cl_t0
        bne :+
        dec cl_t1
:       dec cl_t0
        bra @copy
@spawns:
        jmp cl_forget_spawns

; ---------------------------------------------------------------------------
; Objects
; ---------------------------------------------------------------------------

.segment "BSS"
o_count: .res 2
o_left:  .res 2
o_bits:  .res 2
o_axis:  .res 1
o_index: .res 2
o_mask:  .res 1
.segment "CODE"

; NextSpawn map (a0/a1), area left (a2/a3), top (a4/a5), right (a6/a7),
; bottom (a8/a9), in map pixels, right and bottom exclusive: the next object
; inside the area that hasn't spawned yet, now marked spawned. Carry clear
; with its x in a0/a1, y in a2/a3, type in a4, value in a5 and number in
; a6/a7; carry set when there is none. Call it until carry is set.
cl_next_spawn:
        lda cl_a0
        sta cl_desc
        lda cl_a1
        sta cl_desc+1
        ldy #CL_D_OBJECTS
        lda (cl_desc),y
        sta cl_ptr
        iny
        lda (cl_desc),y
        sta cl_ptr+1
        ora cl_ptr
        bne :+
        sec
        rts
:       ldy #0                  ; count, bits, axis
:       lda (cl_ptr),y
        sta o_count,y
        iny
        cpy #2
        bne :-
        lda (cl_ptr),y
        sta o_bits
        iny
        lda (cl_ptr),y
        sta o_bits+1
        iny
        lda (cl_ptr),y
        sta o_axis
        clc                     ; records start after the 5-byte header
        lda cl_ptr
        adc #5
        sta cl_ptr
        bcc :+
        inc cl_ptr+1
:       stz o_index
        stz o_index+1
        lda #1
        sta o_mask
        lda o_count
        sta o_left
        lda o_count+1
        sta o_left+1
@obj:   lda o_left
        ora o_left+1
        bne :+
        sec
        rts
:       ; major axis past the area's end: no more (records are in that order)
        lda o_axis
        asl a                   ; 0: x at +0 against a6/a7; 1: y at +2 against a8/a9
        tax
        tay
        lda (cl_ptr),y
        cmp cl_a6,x
        iny
        lda (cl_ptr),y
        sbc cl_a7,x
        bcc :+
        sec
        rts
:       ldy #0                  ; inside: left <= x < right and top <= y < bottom
        lda (cl_ptr),y
        cmp cl_a2
        iny
        lda (cl_ptr),y
        sbc cl_a3
        bvc :+
        eor #$80
:       bmi @next
        dey
        lda (cl_ptr),y
        cmp cl_a6
        iny
        lda (cl_ptr),y
        sbc cl_a7
        bvc :+
        eor #$80
:       bpl @next
        iny
        lda (cl_ptr),y
        cmp cl_a4
        iny
        lda (cl_ptr),y
        sbc cl_a5
        bvc :+
        eor #$80
:       bmi @next
        dey
        lda (cl_ptr),y
        cmp cl_a8
        iny
        lda (cl_ptr),y
        sbc cl_a9
        bvc :+
        eor #$80
:       bpl @next
        jsr spawn_bit           ; spawned already?
        and o_mask
        bne @next
        lda (cl_cpu)
        ora o_mask
        sta (cl_cpu)
        ldy #5                  ; found: x, y, type, value, number
:       lda (cl_ptr),y
        sta cl_a0,y
        dey
        bpl :-
        lda o_index
        sta cl_a6
        lda o_index+1
        sta cl_a7
        clc
        rts
@next:  clc
        lda cl_ptr
        adc #6
        sta cl_ptr
        bcc :+
        inc cl_ptr+1
:       inc o_index
        bne :+
        inc o_index+1
:       asl o_mask
        bcc :+
        rol o_mask
:       lda o_left
        bne :+
        dec o_left+1
:       dec o_left
        jmp @obj

; cl_cpu = the byte holding o_index's spawned bit; A = that byte.
spawn_bit:
        lda o_index+1           ; byte = index / 8
        sta cl_cpu+1
        lda o_index
        lsr cl_cpu+1
        ror a
        lsr cl_cpu+1
        ror a
        lsr cl_cpu+1
        ror a
        clc
        adc o_bits
        sta cl_cpu
        lda cl_cpu+1
        adc o_bits+1
        sta cl_cpu+1
        lda (cl_cpu)
        rts

; ForgetSpawns map (a0/a1): every object may spawn again.
cl_forget_spawns:
        lda cl_a0
        sta cl_desc
        lda cl_a1
        sta cl_desc+1
        ldy #CL_D_OBJECTS
        lda (cl_desc),y
        sta cl_ptr
        iny
        lda (cl_desc),y
        sta cl_ptr+1
        ora cl_ptr
        beq @done
        ldy #0
        lda (cl_ptr),y          ; bytes: (count + 7) / 8
        clc
        adc #7
        sta cl_t0
        iny
        lda (cl_ptr),y
        adc #0
        lsr a
        ror cl_t0
        lsr a
        ror cl_t0
        lsr a
        ror cl_t0
        sta cl_t1
        iny
        lda (cl_ptr),y
        sta cl_cpu
        iny
        lda (cl_ptr),y
        sta cl_cpu+1
@clear: lda cl_t0
        ora cl_t1
        beq @done
        lda #0
        sta (cl_cpu)
        inc cl_cpu
        bne :+
        inc cl_cpu+1
:       lda cl_t0
        bne :+
        dec cl_t1
:       dec cl_t0
        bra @clear
@done:  clc
        rts

; ---------------------------------------------------------------------------
; Regions
; ---------------------------------------------------------------------------

; RegionAt map (a0/a1), x (a2/a3), y (a4/a5): A = the first region holding
; that map pixel, carry clear; carry set if none does.
cl_region_at:
        lda cl_a0
        sta cl_desc
        lda cl_a1
        sta cl_desc+1
        stz cl_t3
@each:  lda cl_t3
        jsr cl_region_ptr
        bcs @none
        ldx #0                  ; x, then y: from <= p < from + size
@axis:  txa
        tay
        lda cl_a2,x
        cmp (cl_ptr),y
        iny
        lda cl_a3,x
        sbc (cl_ptr),y
        bvc :+
        eor #$80
:       bmi @next
        dey                     ; p - from < size
        sec
        lda cl_a2,x
        sbc (cl_ptr),y
        sta cl_t0
        iny
        lda cl_a3,x
        sbc (cl_ptr),y
        sta cl_t1
        iny
        iny
        iny
        lda cl_t0
        cmp (cl_ptr),y
        iny
        lda cl_t1
        sbc (cl_ptr),y
        bcs @next
        inx
        inx
        cpx #4
        bne @axis
        lda cl_t3
        clc
        rts
@next:  inc cl_t3
        bra @each
@none:  stz cl_error
        sec
        rts

; ---------------------------------------------------------------------------
; Changing cells
; ---------------------------------------------------------------------------

.segment "BSS"
s_col:  .res 2
s_row:  .res 2
s_tile: .res 1
s_attr: .res 1
s_bits: .res 1
.segment "CODE"

; MapSetCell map (a0/a1), column (a2/a3), row (a4/a5), tile (a6),
; attribute (a7), hit type bits (a8): changes the map, its grid and, when
; the camera shows that map, the cell on screen.
cl_map_set_cell:
        lda cl_a0
        sta q_map
        lda cl_a1
        sta q_map+1
        lda cl_a2
        sta s_col
        lda cl_a3
        sta s_col+1
        lda cl_a4
        sta s_row
        lda cl_a5
        sta s_row+1
        lda cl_a6
        sta s_tile
        lda cl_a7
        sta s_attr
        lda cl_a8
        sta s_bits
        ; fall into set_cell

; set_cell: q_map's cell s_col, s_row gets s_tile, s_attr and s_bits.
set_cell:
        lda q_map
        sta cl_desc
        lda q_map+1
        sta cl_desc+1
        ldy #CL_D_WIDTH         ; offset = row * w + col
        lda (cl_desc),y
        sta cl_mul
        iny
        lda (cl_desc),y
        sta cl_mul+1
        lda s_row
        ldx s_row+1
        jsr cl_mul16
        clc
        lda cl_prod
        adc s_col
        sta off
        lda cl_prod+1
        adc s_col+1
        sta off+1
        lda cl_prod+2
        adc #0
        sta off+2
        ldy #CL_D_LOC+2         ; the map's own bytes, if it is loaded in MIA RAM
        lda (cl_desc),y
        cmp #$04
        bcs @grid
        jsr map_byte
        lda s_tile
        jsr cl_poke
        ldy #CL_D_WIDTH         ; attributes: w x h further on
        lda (cl_desc),y
        sta cl_mul
        iny
        lda (cl_desc),y
        sta cl_mul+1
        ldy #CL_D_HEIGHT
        lda (cl_desc),y
        pha
        iny
        lda (cl_desc),y
        tax
        pla
        jsr cl_mul16
        clc
        lda cl_to
        adc cl_prod
        sta cl_to
        lda cl_to+1
        adc cl_prod+1
        sta cl_to+1
        lda cl_to+2
        adc cl_prod+2
        sta cl_to+2
        lda s_attr
        jsr cl_poke
@grid:  lda s_col               ; the grid
        sta q_x0
        lda s_col+1
        sta q_x0+1
        lda s_row
        sta q_y0
        lda s_row+1
        sta q_y0+1
        jsr cell_bits
        bcs :+
        lda s_bits
        sta (cl_cpu)
:       ; on screen: the camera's map, and a drawn cell
        lda q_map
        cmp cam_map
        jne @done
        lda q_map+1
        cmp cam_map+1
        jne @done
        lda drawn
        jeq @done
        lda s_col               ; dl <= col < dr and dt <= row < db
        cmp dl
        lda s_col+1
        sbc dl+1
        jcc @done
        lda s_col
        cmp dr
        lda s_col+1
        sbc dr+1
        jcs @done
        lda s_row
        cmp dt
        lda s_row+1
        sbc dt+1
        jcc @done
        lda s_row
        cmp db
        lda s_row+1
        sbc db+1
        jcs @done
        lda s_row               ; plane cell: col mod 80, row mod 50
        ldx s_row+1
        ldy #PLANE_ROWS
        jsr mod_byte
        ldx #0
        cmp #25
        bcc :+
        sbc #25
        ldx #2
:       sta run_tr
        stx run_table
        lda s_col
        ldx s_col+1
        ldy #PLANE_COLS
        jsr mod_byte
        cmp #40
        bcc :+
        sbc #40
        inc run_table
:       sta run_tc
        lda #1
        sta run_n
        stz run_kind            ; keep off as it is: poke instead of copying
        jsr plane_cell
        lda s_tile
        jsr cl_poke
        clc
        lda cl_to
        adc #<(MIA_VIDEO_BG_ATTR_OFFSET - MIA_VIDEO_BG_NT_OFFSET)
        sta cl_to
        lda cl_to+1
        adc #>(MIA_VIDEO_BG_ATTR_OFFSET - MIA_VIDEO_BG_NT_OFFSET)
        sta cl_to+1
        lda cl_to+2
        adc #0
        sta cl_to+2
        lda s_attr
        jsr cl_poke
@done:  clc
        rts

; cl_to = the map's byte at off: its location plus off.
map_byte:
        ldy #CL_D_LOC
        clc
        lda (cl_desc),y
        adc off
        sta cl_to
        iny
        lda (cl_desc),y
        adc off+1
        sta cl_to+1
        iny
        lda (cl_desc),y
        adc off+2
        sta cl_to+2
        rts

; cl_to = the plane cell run_table (with the set), run_tr, run_tc's tile byte.
plane_cell:
        ldy run_tr
        lda run_table
        ldx cam_set
        beq :+
        ora #4
:       tax
        clc
        lda row40_lo,y
        adc table_lo,x
        sta cl_to
        lda row40_hi,y
        adc table_hi,x
        sta cl_to+1
        clc
        lda cl_to
        adc run_tc
        sta cl_to
        lda cl_to+1
        adc #0
        sta cl_to+1
        clc
        lda cl_to
        adc #<MIA_VIDEO_BG_NT_OFFSET
        sta cl_to
        lda cl_to+1
        adc #>MIA_VIDEO_BG_NT_OFFSET
        sta cl_to+1
        lda #^MIA_VIDEO_BG_NT_OFFSET
        adc #0
        sta cl_to+2
        rts

; MapStamp map (a0/a1), column (a2/a3), row (a4/a5), stamp table (a6/a7):
; sets every cell of the stamp with its top-left at that cell. A stamp
; table: width, height, then its tiles, attributes and hit type bits, each
; width x height bytes row by row.
cl_map_stamp:
        lda cl_a0
        sta q_map
        lda cl_a1
        sta q_map+1
        lda cl_a7
        sta st_ptr+1
        lda cl_a6
        sta st_ptr
        lda (cl_a6)
        sta st_w
        ldy #1
        lda (cl_a6),y
        sta st_h
        lda st_w                ; cells = w * h
        sta cl_mul
        stz cl_mul+1
        lda st_h
        ldx #0
        jsr cl_mul16
        lda cl_prod
        sta st_cells
        lda cl_prod+1
        sta st_cells+1
        lda cl_a2
        sta st_col
        lda cl_a3
        sta st_col+1
        lda cl_a4
        sta s_row
        lda cl_a5
        sta s_row+1
        stz st_i
        stz st_i+1
        stz st_y
@row:   lda st_y
        cmp st_h
        jcs @done
        lda st_col
        sta s_col
        lda st_col+1
        sta s_col+1
        stz st_x
@cell:  lda st_x
        cmp st_w
        jcs @next_row
        clc                     ; the cell's bytes: tables at 2, 2 + n, 2 + 2n
        lda st_ptr
        adc #2
        sta cl_cpu
        lda st_ptr+1
        adc #0
        sta cl_cpu+1
        clc
        lda cl_cpu
        adc st_i
        sta cl_cpu
        lda cl_cpu+1
        adc st_i+1
        sta cl_cpu+1
        lda (cl_cpu)
        sta s_tile
        jsr st_next_plane
        lda (cl_cpu)
        sta s_attr
        jsr st_next_plane
        lda (cl_cpu)
        sta s_bits
        jsr set_cell
        inc st_i
        bne :+
        inc st_i+1
:       inc s_col
        bne :+
        inc s_col+1
:       inc st_x
        bra @cell
@next_row:
        inc s_row
        bne :+
        inc s_row+1
:       inc st_y
        bra @row
@done:  clc
        rts

; cl_cpu moves on by the stamp's cell count, to the next table.
st_next_plane:
        clc
        lda cl_cpu
        adc st_cells
        sta cl_cpu
        lda cl_cpu+1
        adc st_cells+1
        sta cl_cpu+1
        rts

.segment "BSS"
st_ptr:   .res 2
st_w:     .res 1
st_h:     .res 1
st_x:     .res 1
st_y:     .res 1
st_col:   .res 2
st_i:     .res 2
st_cells: .res 2
