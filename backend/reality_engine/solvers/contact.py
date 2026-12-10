"""Deterministic CPU contact replay over a snapshot of the shared Y-up world."""
import math
from .mechanics import _region_at


def simulate_contact(world,duration=3.0,step=.004,max_samples=200):
    try:
        from panda3d.bullet import (BulletBoxShape,BulletConeShape,BulletCylinderShape,
                                   BulletPlaneShape,BulletRigidBodyNode,BulletSphereShape,BulletWorld,YUp)
        from panda3d.core import BitMask32,NodePath,Quat,Vec3
    except ImportError:
        raise ValueError("Solid contact uses the optional Bullet dependency in requirements-physics.txt") from None

    if not all(type(value) in (int,float) and math.isfinite(value) and value>0 for value in (duration,step)):
        raise ValueError("Contact duration and step must be positive finite seconds")
    steps=math.ceil(duration/min(.008,step))
    if steps>12000:
        raise ValueError("Solid contact permits at most 12,000 substeps")
    dt=duration/steps
    laws=world["physicalLaws"]
    if world["constraints"] or laws.get("nBodyGravity") or laws.get("customForceExpressions"):
        raise ValueError("Use an analytic mechanics or rotary-drive experiment for constraints, gravity between bodies, or custom forces")
    if len(world["entities"])>160:
        raise ValueError("Solid contact supports up to 160 scene bodies")
    engine=BulletWorld()
    gravity=Vec3(*world["environment"]["gravity"])
    engine.setGravity(gravity)
    bodies=[]
    for entity in world["entities"]:
        geometry=entity["geometry"]
        kind=geometry["type"]
        if kind=="pointCloud":
            continue
        if entity["pose"]["frameId"]!="world" or entity["pose"]["scale"]!=[1,1,1]:
            raise ValueError("Solid contact requires registered world poses and dimensions authored in metres")
        radius=geometry.get("radius")
        if kind=="sphere":
            shape=BulletSphereShape(radius)
            extent=radius
        elif kind=="box":
            half=[value*.5 for value in geometry["size"]]
            shape=BulletBoxShape(Vec3(*half))
            extent=min(half)
        elif kind=="cylinder":
            shape=BulletCylinderShape(radius,geometry["height"],YUp)
            extent=min(radius,geometry["height"]*.5)
        elif kind=="cone":
            shape=BulletConeShape(radius,geometry["height"],YUp)
            extent=min(radius,geometry["height"]*.5)
        elif kind=="plane":
            normal=Vec3(*geometry.get("normal",[0,1,0]))
            if not normal.normalize():
                raise ValueError("Collision plane requires a nonzero normal")
            shape=BulletPlaneShape(normal,geometry.get("offset",0))
            extent=0
        else:
            raise ValueError(f"Solid contact has no verified collider for {kind}. Select an analytic model or supported primitive.")
        node=BulletRigidBodyNode(entity["id"])
        node.addShape(shape)
        # Positive-distance speculative contacts can dissipate the approach velocity
        # before Bullet evaluates restitution, especially at smaller time steps.
        node.setContactProcessingThreshold(0)
        dynamics=entity["dynamics"]
        static=entity["isStatic"] or kind=="plane"
        mass=dynamics["mass"]["value"]
        if not static and (mass is None or not math.isfinite(mass) or mass<=0):
            raise ValueError(f"Provide a positive measured or authored mass for {entity['name']}")
        node.setMass(0 if static else mass)
        node.setFriction(entity["material"]["friction"]["value"] or 0)
        restitution=dynamics.get("restitutionOverride",entity["material"]["restitution"]["value"])
        node.setRestitution(restitution if restitution is not None else 0)
        path=NodePath(node)
        path.setPos(Vec3(*entity["pose"]["position"]))
        path.setQuat(Quat(*entity["pose"]["orientation"]))
        if not laws.get("enableBodyCollisions",True) or not entity.get("collisionEnabled",True):
            node.setIntoCollideMask(BitMask32.allOff())
        if not static:
            node.setLinearVelocity(Vec3(*dynamics["velocity"]))
            node.setAngularVelocity(Vec3(*dynamics["angularVelocity"]))
            node.setCcdMotionThreshold(extent*.5)
            node.setCcdSweptSphereRadius(extent*.55)
        engine.attachRigidBody(node)
        if not static:
            bodies.append((entity,node,path,mass))
    if not bodies:
        raise ValueError("Solid contact needs at least one movable primitive with mass")

    def sample(time):
        return {"t":time,"entities":[{"id":item["id"],"position":list(path.getPos()),
                "orientation":[quat.getR(),quat.getI(),quat.getJ(),quat.getK()],
                "velocity":list(node.getLinearVelocity()),"angularVelocity":list(node.getAngularVelocity())}
                for item,node,path,_ in bodies for quat in [path.getQuat()]]}

    stride=max(1,math.ceil(steps/min(400,max(2,int(max_samples)))))
    frames=[sample(0)]
    for index in range(1,steps+1):
        for item,node,path,mass in bodies:
            properties=item["dynamics"]
            force=Vec3(*properties["appliedForce"])
            air=world["environment"]
            region=_region_at(path.getPos(),world["regions"])
            fluid=region.get("fluidDensityKgM3") if region else None
            local_gravity=Vec3(*region["gravity"]) if region and region.get("gravity") is not None else gravity
            density=fluid if fluid is not None else (air["airDensityKgM3"]["value"] or 0)
            wind=region.get("windVelocityMS") if region else None
            relative=node.getLinearVelocity()-Vec3(*(wind if wind is not None else air["windVelocityMS"]))
            linear=properties["linearDrag"]["value"] or 0
            lumped=properties["quadraticDrag"]["value"] or 0
            coefficient=.5*density*properties.get("dragCoefficient",0)*properties.get("referenceAreaM2",0)
            force-=relative*(linear+(lumped+coefficient)*relative.length())
            force+=(local_gravity-gravity)*mass
            charge=properties["charge"]["value"] or 0
            if charge:
                electric=region.get("electricField") if region else None
                magnetic=region.get("magneticField") if region else None
                electric=Vec3(*(electric if electric is not None else air["electricField"]))
                magnetic=Vec3(*(magnetic if magnetic is not None else air["magneticField"]))
                force+=(electric+node.getLinearVelocity().cross(magnetic))*charge
            if fluid is not None:
                volume=item["geometry"]["volumeM3"]
                if volume is not None:
                    force-=local_gravity*(fluid*volume)
            torque=Vec3(*properties["appliedTorque"])-node.getAngularVelocity()*(properties["angularDamping"]["value"] or 0)
            if (force.lengthSquared() or torque.lengthSquared()) and not node.isActive():
                node.setActive(True)
            if force.lengthSquared():
                node.applyCentralForce(force)
            if torque.lengthSquared():
                node.applyTorque(torque)
        engine.doPhysics(dt,0,dt)
        if index%stride==0 or index==steps:
            frames.append(sample(index*dt))
    rows=[[frame["t"],*frame["entities"][0]["position"],*frame["entities"][0]["velocity"]] for frame in frames]
    return {"worldId":world["id"],"method":"Bullet rigid-body contact","stepSeconds":dt,
            "temporalStates":frames,"rows":rows,"columns":["time_s","x_m","y_m","z_m","vx_m_s","vy_m_s","vz_m_s"],
            "limitations":["Primitive convex colliders and static planes. Bullet uses fixed substeps, swept-sphere CCD, and approximate contact friction.",
                           "Bullet multiplies the two restitution coefficients. An explicit object value overrides the material. Unknown restitution assumes zero for this run.",
                           "Drag uses authored coefficients and area with relative flow. Fluid regions use a full-immersion buoyancy approximation for bodies whose centers lie inside.",
                           "Prescribed fields exert Lorentz force on charged bodies. There is no feedback into the field.",
                           "Contact replay is separate from the idealized spring and rotary-drive experiments. Tooth contact is unsupported."]}
