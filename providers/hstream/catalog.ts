import { Catalog } from "../types";

export const catalog: Catalog[] = [
  {
    title: "Recently Uploaded",
    filter: "/search?order=recently-uploaded",
  },
  {
    title: "Recently Released",
    filter: "/search?order=recently-released",
  },
  {
    title: "Most Viewed",
    filter: "/search?order=view-desc",
  },
  {
    title: "Most Liked",
    filter: "/search?order=like-desc",
  },
  {
    title: "4K UHD",
    filter: "/search?tags[0]=4k",
  },
];

export const genres: Catalog[] = [
  { title: "Anal", filter: "/search?tags[0]=anal" },
  { title: "Big Boobs", filter: "/search?tags[0]=big-boobs" },
  { title: "Blow Job", filter: "/search?tags[0]=blow-job" },
  { title: "Bondage", filter: "/search?tags[0]=bondage" },
  { title: "Creampie", filter: "/search?tags[0]=creampie" },
  { title: "Futanari", filter: "/search?tags[0]=futanari" },
  { title: "Incest", filter: "/search?tags[0]=incest" },
  { title: "MILF", filter: "/search?tags[0]=milf" },
  { title: "School Girl", filter: "/search?tags[0]=school-girl" },
  { title: "Uncensored", filter: "/search?tags[0]=uncensored" },
  { title: "Vanilla", filter: "/search?tags[0]=vanilla" },
  { title: "Yuri", filter: "/search?tags[0]=yuri" },
];
