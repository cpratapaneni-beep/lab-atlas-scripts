//@region j32-L5931
/* ================= PHOTOGRAPHY =================
   Every photograph on this page is declared here and nowhere else.

   HOW TO ADD ONE
   1. Encode the file:      base64 -w0 som.jpg
   2. Paste it as the value, with the data-URI prefix:
        SOM: ''
   3. That is the whole change. Nothing else needs editing.

   A plain URL works too ('https://.../som.jpg'), but the rest of this file is
   deliberately self-contained - the typeface and the shield are both embedded -
   so a URL is the one thing here that will break on a machine with no network.
   Prefer the data URI.

   SIZES, so a photograph is not shipped larger than it is drawn:
     opening   1400 x 1120  (5:4)   one campus or architecture frame
     unit      320 x 240    (4:3)   the building or institute, one per row
     landing   see each slot below; the landing prints the size in an empty slot

   Leave a slot as an empty string and the page prints that unit's key on a
   tinted ground instead. That is a designed state, not a broken one, so a
   partial set is fine: fill in the schools you have and leave the rest.

   The keys below are the INSTS keys and must not be renamed. */
const PHOTOS = {
  opening: '',
  openingCredit: '',        // optional, printed over the photograph
  unit: {"SOM": '', "CHOA": '', "Winship": '', "RSPH": '', "Nursing": '', "ECAS": '', "EPC": '', "Vaccine": '', "ECCRI": ''},   // the schools' and institutes' photographs: atlas rows, tiles and the landing's strip
  /* the landing page, one photograph per slot (scripts/landing_images.py fills
     these from a folder of files named after the slots) */
  landing: {
    'hero-1':       '',     //  900 x 1200 (3:4)  hands at a lab bench
    'hero-2':       '',     // 1200 x  900 (4:3)  a lab team at a whiteboard
    'hero-3':       '',     // 1200 x  900 (4:3)  a microscope or imaging suite
    'hero-4':       '',     //  900 x 1200 (3:4)  someone working through data on a screen
    'note-warning': '',     // 1200 x 1200 (1:1)  a lab notebook or bench detail
    'note-method':  ''      // 1200 x 1200 (1:1)  a paper, a figure or a dataset
  }
};


//@endregion j32-L5931
