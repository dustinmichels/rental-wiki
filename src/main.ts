import "maplibre-gl/dist/maplibre-gl.css";
import "./main.css";
import { createApp } from "vue";
import App from "./App.vue";
import AdminPage from "./AdminPage.vue";
import { AREAS, areaFromPath } from "./areas";
import HomePage from "./HomePage.vue";

// Old links put the area in ?area= (none meant the first area): move it into the path.
const q = new URLSearchParams(location.search);
if (location.pathname === "/" && q.size) {
  const id = q.get("area") ?? AREAS[0]!.id;
  q.delete("area");
  const rest = q.toString().replace(/=(?=&|$)/g, ""); // ?about, not ?about=
  history.replaceState(null, "", `/${id}${rest && `?${rest}`}`);
}

const page =
  location.pathname === "/admin" ? AdminPage : areaFromPath(location.pathname) ? App : HomePage;
createApp(page).mount("#app");
