V5 Simulator for Robot Archive
==============================
Put this whole "sim" folder in the root of the robot-archive site repo (next to index.html),
commit and push. GitHub Pages serves it at https://robotarchive.net/sim/

Files:
  index.html   the simulator (everything in one file)
  field.json   Override field model (from VEX's field CAD), loaded by the 3D view
  pieces.json  Pin and Cup models

Projects, robots and controller setups are saved in each visitor's own browser (localStorage).
Nothing is sent to the Robot Archive API.
