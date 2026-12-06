import "./main.css";
import { createApp } from "vue";
import { AREAS, areaFromPath } from "./areas";

// Old links put the area in ?area= (none meant the first area): move it into the path.
const q = new URLSearchParams(location.search);
if (location.pathname === "/" && q.size) {
  const id = q.get("area") ?? AREAS[0]!.id;
  q.delete("area");
  const rest = q.toString();
  history.replaceState(null, "", `/${id}${rest && `?${rest}`}`);
}

// Each page is its own chunk, so the home page doesn't download the map library.
const page =
  location.pathname === "/admin"
    ? import("./AdminPage.vue")
    : areaFromPath(location.pathname)
      ? import("./App.vue")
      : import("./HomePage.vue");
page.then((m) => createApp(m.default).mount("#app"));
