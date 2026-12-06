# Notes

## Boston's address file

`boston.json` is about 16 MB raw, 2.7 MB gzipped (the other towns are 0.4–0.6 MB each). It loads
when a search has no town after the comma, when App.vue prefetches every town while idle, and when
a `?parcel=` link opens (`openParcel` looks the id up in `allPlaces()`). If that gets slow on
phones, split Boston into one file per neighborhood (index.json already maps each file to its
place names), and have `?parcel=` links find their town without loading every file.
