#include "Core/REWorldManagerSubsystem.h"
#include "Core/REScientificBridgeSubsystem.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "DrawDebugHelpers.h"
#include "Engine/GameInstance.h"
#include "Engine/World.h"

namespace
{
    bool ReadVector(const FJsonObject& Object, const TCHAR* Field, FVector& Out)
    {
        const TArray<TSharedPtr<FJsonValue>>* Values = nullptr;
        if (!Object.TryGetArrayField(Field, Values) || Values->Num() != 3) return false;
        FVector Value;
        for (int32 Index = 0; Index < 3; ++Index)
            if (!(*Values)[Index]->TryGetNumber(Value[Index])) return false;
        if (Value.ContainsNaN()) return false;
        Out = Value;
        return true;
    }

    FQuat ReadWorldOrientation(const FJsonObject& Object, const TCHAR* Field)
    {
        const TArray<TSharedPtr<FJsonValue>>* Values = nullptr;
        if (!Object.TryGetArrayField(Field, Values) || Values->Num() != 4) return FQuat::Identity;
        return RECoords::WorldWxyzToUnreal((*Values)[0]->AsNumber(), (*Values)[1]->AsNumber(), (*Values)[2]->AsNumber(), (*Values)[3]->AsNumber());
    }

    TSharedPtr<FJsonObject> ParseObject(const FString& Json)
    {
        TSharedPtr<FJsonObject> Object;
        FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json), Object);
        return Object;
    }

    TArray<TSharedPtr<FJsonValue>> JsonVector(const FVector& Vector)
    {
        return {MakeShared<FJsonValueNumber>(Vector.X), MakeShared<FJsonValueNumber>(Vector.Y), MakeShared<FJsonValueNumber>(Vector.Z)};
    }
}

void UREWorldManagerSubsystem::SyncFromUnrealAdapterJson(const FString& AdapterJson)
{
    if (const auto Root = ParseObject(AdapterJson)) SyncFromUnrealAdapter(*Root);
}

bool UREWorldManagerSubsystem::SyncFromUnrealAdapter(const FJsonObject& State)
{
    const TArray<TSharedPtr<FJsonValue>>* ActorsArr = nullptr;
    if (!State.TryGetArrayField(TEXT("actors"), ActorsArr)) return false;
    PlaybackFrames.Reset();
    PlaybackTime = 0.0;
    bSimulationPaused = true;
    FString NewWorldId;
    if (State.TryGetStringField(TEXT("worldId"), NewWorldId) && NewWorldId != WorldId)
    {
        SelectEntity(nullptr);
        WorldId = MoveTemp(NewWorldId);
    }
    State.TryGetStringField(TEXT("worldName"), WorldName);
    FVector Gravity;
    if (ReadVector(State, TEXT("gravityCmS2"), Gravity)) VerticalGravity = Gravity.Z / 100.0;
    DistanceLinks.Reset();
    const TArray<TSharedPtr<FJsonValue>>* Constraints = nullptr;
    if (State.TryGetArrayField(TEXT("constraints"), Constraints))
        for (const auto& Value : *Constraints)
        {
            const auto Link = Value->AsObject();
            if (Link && Link->GetStringField(TEXT("type")) == TEXT("distance"))
                DistanceLinks.Emplace(Link->GetStringField(TEXT("bodyA")), Link->GetStringField(TEXT("bodyB")));
        }
    TSet<FString> SeenIds;
    for (const TSharedPtr<FJsonValue>& Val : *ActorsArr)
    {
        const TSharedPtr<FJsonObject> Obj = Val->AsObject();
        if (!Obj.IsValid()) continue;
        FREEntityDescriptor Desc;
        Desc.Id = Obj->GetStringField(TEXT("actorId"));
        Desc.Name = Obj->GetStringField(TEXT("label"));
        Desc.Kind = Obj->GetStringField(TEXT("kind"));
        Desc.bIsStatic = Obj->GetStringField(TEXT("mobility")) == TEXT("Static");
        SeenIds.Add(Desc.Id);
        ReadVector(*Obj, TEXT("locationCm"), Desc.LocationCm);
        Desc.Orientation = ReadWorldOrientation(*Obj, TEXT("orientationQuat"));
        FVector WorldScale;
        if (ReadVector(*Obj, TEXT("scale"), WorldScale)) Desc.Scale = FVector(WorldScale.X, WorldScale.Z, WorldScale.Y);
        const TSharedPtr<FJsonObject>* GeomObj = nullptr;
        if (Obj->TryGetObjectField(TEXT("geometry"), GeomObj))
        {
            Desc.GeometryType = (*GeomObj)->GetStringField(TEXT("type"));
            if ((*GeomObj)->HasField(TEXT("radius"))) Desc.RadiusCm = static_cast<float>((*GeomObj)->GetNumberField(TEXT("radius")) * 100.0);
            if ((*GeomObj)->HasField(TEXT("height"))) Desc.HeightCm = static_cast<float>((*GeomObj)->GetNumberField(TEXT("height")) * 100.0);
            FVector Size;
            if (ReadVector(**GeomObj, TEXT("size"), Size)) Desc.BoxSizeCm = FVector(Size.X, Size.Z, Size.Y) * 100.0;
            const TArray<TSharedPtr<FJsonValue>>* Vertices = nullptr;
            if (Desc.GeometryType == TEXT("pointCloud") && (*GeomObj)->TryGetArrayField(TEXT("vertices"), Vertices))
                for (int32 Index = 0; Index < FMath::Min(Vertices->Num(), 5000); ++Index)
                {
                    const TArray<TSharedPtr<FJsonValue>>* Coordinates = nullptr;
                    if ((*Vertices)[Index]->TryGetArray(Coordinates) && Coordinates->Num() == 3)
                        Desc.PointCloudCm.Add(RECoords::MetersYUpToUnrealCm(
                            FVector((*Coordinates)[0]->AsNumber(), (*Coordinates)[1]->AsNumber(), (*Coordinates)[2]->AsNumber())));
                }
        }
        const TSharedPtr<FJsonObject>* Material = nullptr;
        FString Hex;
        if (Obj->TryGetObjectField(TEXT("material"), Material) && (*Material)->TryGetStringField(TEXT("color"), Hex))
            Desc.Color = FLinearColor::FromSRGBColor(FColor::FromHex(Hex));
        const TSharedPtr<FJsonObject>* Physics = nullptr;
        if (Obj->TryGetObjectField(TEXT("physics"), Physics))
        {
            ReadVector(**Physics, TEXT("velocityCmS"), Desc.VelocityCmS);
            Desc.MassKg.Unit = TEXT("kg");
            Desc.MassKg.bHasValue = (*Physics)->TryGetNumberField(TEXT("massKg"), Desc.MassKg.Value);
        }
        TObjectPtr<AREPhysicalEntityActor>* Existing = SpawnedEntities.Find(Desc.Id);
        AREPhysicalEntityActor* Actor = Existing ? Existing->Get() : nullptr;
        if (!IsValid(Actor))
        {
            FActorSpawnParameters Spawn;
            Spawn.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
            Actor = GetWorld()->SpawnActor<AREPhysicalEntityActor>(Desc.LocationCm, FRotator::ZeroRotator, Spawn);
        }
        if (Actor) { SpawnedEntities.Add(Desc.Id, Actor); Actor->ConfigureFromDescriptor(Desc); Actor->SetShowOverlays(bShowOverlays); }
    }
    TArray<FString> Stale;
    for (auto& Pair : SpawnedEntities) if (!SeenIds.Contains(Pair.Key)) { if (Pair.Value) Pair.Value->Destroy(); Stale.Add(Pair.Key); }
    for (const FString& Id : Stale) SpawnedEntities.Remove(Id);
    if (!SpawnedEntities.Contains(SelectedId)) SelectedId.Reset();
    return true;
}

void UREWorldManagerSubsystem::LoadSimulationPlaybackJson(const FString& SimResultJson)
{
    PlaybackFrames.Reset(); PlaybackTime = 0.0;
    TSharedPtr<FJsonObject> Root;
    TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(SimResultJson);
    if (!FJsonSerializer::Deserialize(Reader, Root) || !Root.IsValid()) return;
    const TArray<TSharedPtr<FJsonValue>>* States = nullptr;
    if (!Root->TryGetArrayField(TEXT("temporalStates"), States))
    {
        const TArray<TSharedPtr<FJsonValue>>* Results = nullptr;
        if (Root->TryGetArrayField(TEXT("results"), Results))
        {
            for (const auto& RVal : *Results)
            {
                const TSharedPtr<FJsonObject>* ResObj = nullptr;
                if (RVal->AsObject().IsValid() && RVal->AsObject()->TryGetObjectField(TEXT("result"), ResObj) && (*ResObj)->TryGetArrayField(TEXT("temporalStates"), States)) break;
            }
        }
    }
    if (!States) return;
    for (const auto& SVal : *States)
    {
        const TSharedPtr<FJsonObject> SObj = SVal->AsObject();
        if (!SObj.IsValid()) continue;
        FRETemporalFrame Frame; Frame.TimeSeconds = SObj->GetNumberField(TEXT("t"));
        const TArray<TSharedPtr<FJsonValue>>* Ents = nullptr;
        if (SObj->TryGetArrayField(TEXT("entities"), Ents))
        {
            for (const auto& EVal : *Ents)
            {
                const TSharedPtr<FJsonObject> EObj = EVal->AsObject();
                if (!EObj.IsValid()) continue;
                const FString Id = EObj->GetStringField(TEXT("id"));
                const TArray<TSharedPtr<FJsonValue>>* P = nullptr; const TArray<TSharedPtr<FJsonValue>>* V = nullptr;
                const TArray<TSharedPtr<FJsonValue>>* A = nullptr; const TArray<TSharedPtr<FJsonValue>>* F = nullptr;
                if (EObj->TryGetArrayField(TEXT("position"), P) && P->Num() == 3) Frame.EntityLocationsCm.Add(Id, RECoords::MetersYUpToUnrealCm(FVector((*P)[0]->AsNumber(), (*P)[1]->AsNumber(), (*P)[2]->AsNumber())));
                if (EObj->TryGetArrayField(TEXT("velocity"), V) && V->Num() == 3) Frame.EntityVelocitiesCmS.Add(Id, RECoords::MetersYUpToUnrealCm(FVector((*V)[0]->AsNumber(), (*V)[1]->AsNumber(), (*V)[2]->AsNumber())));
                if (EObj->TryGetArrayField(TEXT("acceleration"), A) && A->Num() == 3) Frame.EntityAccelerationsCmS2.Add(Id, RECoords::MetersYUpToUnrealCm(FVector((*A)[0]->AsNumber(), (*A)[1]->AsNumber(), (*A)[2]->AsNumber())));
                if (EObj->TryGetArrayField(TEXT("force"), F) && F->Num() == 3) Frame.EntityForcesN.Add(Id, FVector((*F)[0]->AsNumber(), -(*F)[2]->AsNumber(), (*F)[1]->AsNumber()));
                Frame.EntityOrientations.Add(Id, ReadWorldOrientation(*EObj, TEXT("orientation")));
            }
        }
        PlaybackFrames.Add(MoveTemp(Frame));
    }
    if (!PlaybackFrames.IsEmpty()) bSimulationPaused = false;
    ApplyFrameAtTime(0.0);
}

void UREWorldManagerSubsystem::ApplyFrameAtTime(double T)
{
    if (PlaybackFrames.Num() < 2) return;
    int32 Idx = 0;
    while (Idx < PlaybackFrames.Num() - 2 && PlaybackFrames[Idx + 1].TimeSeconds < T) ++Idx;
    const FRETemporalFrame& A = PlaybackFrames[Idx], &B = PlaybackFrames[Idx + 1];
    const float Alpha = static_cast<float>(FMath::Clamp((T - A.TimeSeconds) / FMath::Max(1e-9, B.TimeSeconds - A.TimeSeconds), 0.0, 1.0));
    for (auto& Pair : SpawnedEntities)
    {
        if (!Pair.Value) continue;
        const FVector* PA = A.EntityLocationsCm.Find(Pair.Key), *PB = B.EntityLocationsCm.Find(Pair.Key);
        const FVector* VA = A.EntityVelocitiesCmS.Find(Pair.Key), *VB = B.EntityVelocitiesCmS.Find(Pair.Key);
        const FVector* AA = A.EntityAccelerationsCmS2.Find(Pair.Key), *FA = A.EntityForcesN.Find(Pair.Key);
        const FQuat* QA = A.EntityOrientations.Find(Pair.Key), *QB = B.EntityOrientations.Find(Pair.Key);
        if (PA && PB)
        {
            Pair.Value->ApplySimulatedState(
                FMath::Lerp(*PA, *PB, Alpha), (QA && QB) ? FQuat::Slerp(*QA, *QB, Alpha) : Pair.Value->GetDescriptor().Orientation,
                (VA && VB) ? FMath::Lerp(*VA, *VB, Alpha) : FVector::ZeroVector,
                AA ? *AA : FVector::ZeroVector,
                FA ? *FA : FVector::ZeroVector);
        }
    }
}

void UREWorldManagerSubsystem::Tick(float DeltaTime)
{
    for (const auto& Link : DistanceLinks)
    {
        const auto* A = SpawnedEntities.Find(Link.Key);
        const auto* B = SpawnedEntities.Find(Link.Value);
        if (A && B && IsValid(A->Get()) && IsValid(B->Get()))
            DrawDebugLine(GetWorld(), (*A)->GetActorLocation(), (*B)->GetActorLocation(), FColor(181, 185, 179), false, -1.0f, 0, 2.0f);
    }
    if (bSimulationPaused || PlaybackFrames.Num() < 2) return;
    PlaybackTime = FMath::Min(PlaybackTime + DeltaTime * TimeScale, PlaybackFrames.Last().TimeSeconds);
    ApplyFrameAtTime(PlaybackTime);
    if (PlaybackTime >= PlaybackFrames.Last().TimeSeconds) bSimulationPaused = true;
}

void UREWorldManagerSubsystem::TogglePause()
{
    if (PlaybackFrames.IsEmpty()) return;
    if (bSimulationPaused && PlaybackTime >= PlaybackFrames.Last().TimeSeconds) PlaybackTime = PlaybackFrames[0].TimeSeconds;
    bSimulationPaused = !bSimulationPaused;
}

void UREWorldManagerSubsystem::StepOnce()
{
    bSimulationPaused = true;
    if (PlaybackFrames.Num() < 2) return;
    const FRETemporalFrame* Next = PlaybackFrames.FindByPredicate([this](const FRETemporalFrame& Frame) { return Frame.TimeSeconds > PlaybackTime + UE_DOUBLE_SMALL_NUMBER; });
    if (!Next) return;
    PlaybackTime = Next->TimeSeconds;
    ApplyFrameAtTime(PlaybackTime);
}

void UREWorldManagerSubsystem::ToggleOverlays()
{
    bShowOverlays = !bShowOverlays;
    for (auto& Pair : SpawnedEntities) if (Pair.Value) Pair.Value->SetShowOverlays(bShowOverlays);
}

void UREWorldManagerSubsystem::RequestUndo()
{
    SendWorldRequest(TEXT("/api/world/undo"), MakeShared<FJsonObject>(), TEXT("World synchronized"), true);
}

void UREWorldManagerSubsystem::RequestRedo()
{
    SendWorldRequest(TEXT("/api/world/redo"), MakeShared<FJsonObject>(), TEXT("World synchronized"), true);
}

void UREWorldManagerSubsystem::SelectEntity(AREPhysicalEntityActor* Actor)
{
    if (auto* Old = GetSelectedEntity()) Old->SetSelected(false);
    SelectedId = IsValid(Actor) ? Actor->GetDescriptor().Id : FString();
    if (auto* Selected = GetSelectedEntity()) Selected->SetSelected(true);
}

AREPhysicalEntityActor* UREWorldManagerSubsystem::GetSelectedEntity() const
{
    const auto* Actor = SpawnedEntities.Find(SelectedId);
    return Actor && IsValid(Actor->Get()) ? Actor->Get() : nullptr;
}

void UREWorldManagerSubsystem::MoveSelectedEntity(const FVector& TargetCm)
{
    const auto* Selected = GetSelectedEntity();
    if (!Selected || Selected->GetDescriptor().bIsStatic) return;
    for (const auto& Link : DistanceLinks)
        if (Link.Key == SelectedId || Link.Value == SelectedId)
        {
            Status = TEXT("Use scientific tools to edit constrained apparatus.");
            return;
        }
    const auto Pose = MakeShared<FJsonObject>();
    Pose->SetArrayField(TEXT("position"), JsonVector(RECoords::UnrealCmToMetersYUp(TargetCm)));
    const auto Patch = MakeShared<FJsonObject>();
    Patch->SetObjectField(TEXT("pose"), Pose);
    const auto Params = MakeShared<FJsonObject>();
    Params->SetObjectField(TEXT("patch"), Patch);
    Params->SetStringField(TEXT("entityId"), SelectedId);
    ExecuteAction(TEXT("world.updateEntity"), Params);
}

void UREWorldManagerSubsystem::OpenTemplate(const FString& TemplateName)
{
    const auto Body = MakeShared<FJsonObject>();
    Body->SetStringField(TEXT("template"), TemplateName);
    SendWorldRequest(TEXT("/api/world/template"), Body, TEXT("World ready"), true);
}

void UREWorldManagerSubsystem::SubmitPrompt(const FString& Prompt)
{
    if (Prompt.TrimStartAndEnd().IsEmpty()) return;
    const auto Body = MakeShared<FJsonObject>();
    Body->SetStringField(TEXT("prompt"), Prompt);
    TArray<TSharedPtr<FJsonValue>> Selection;
    if (GetSelectedEntity()) Selection.Add(MakeShared<FJsonValueString>(SelectedId));
    Body->SetArrayField(TEXT("selectedIds"), Selection);
    SendWorldRequest(TEXT("/api/prompt"), Body, TEXT("Scientific plan complete"), true);
}

void UREWorldManagerSubsystem::RunMechanics()
{
    const auto Params = MakeShared<FJsonObject>();
    Params->SetNumberField(TEXT("durationSeconds"), 4.0);
    Params->SetNumberField(TEXT("stepSeconds"), 0.01);
    ExecuteAction(TEXT("sim.mechanics"), Params);
}

void UREWorldManagerSubsystem::SetVerticalGravity(double GravityY)
{
    if (!FMath::IsFinite(GravityY)) return;
    const auto Params = MakeShared<FJsonObject>();
    Params->SetArrayField(TEXT("gravity"), JsonVector(FVector(0, GravityY, 0)));
    ExecuteAction(TEXT("world.setEnvironment"), Params);
}

void UREWorldManagerSubsystem::SaveWorld(const FString& Name)
{
    FString Filename = Name.TrimStartAndEnd();
    if (Filename.IsEmpty()) { Status = TEXT("Enter a name for the world."); return; }
    Filename.RemoveFromEnd(TEXT(".rdbg.json"));
    const auto Body = MakeShared<FJsonObject>();
    Body->SetStringField(TEXT("filename"), Filename);
    SendWorldRequest(TEXT("/api/worlds/save"), Body, TEXT("World saved"), false);
}

void UREWorldManagerSubsystem::LoadWorld(const FString& Filename)
{
    FString CleanName = Filename.TrimStartAndEnd();
    if (CleanName.IsEmpty()) { Status = TEXT("Enter the saved world filename."); return; }
    if (!CleanName.EndsWith(TEXT(".rdbg.json"))) CleanName += TEXT(".rdbg.json");
    const auto Body = MakeShared<FJsonObject>();
    Body->SetStringField(TEXT("filename"), CleanName);
    SendWorldRequest(TEXT("/api/worlds/load"), Body, TEXT("Saved world opened"), true);
}

void UREWorldManagerSubsystem::ExecuteAction(const FString& Action, const TSharedRef<FJsonObject>& Params)
{
    const auto Command = MakeShared<FJsonObject>();
    Command->SetStringField(TEXT("id"), TEXT("action"));
    Command->SetStringField(TEXT("action"), Action);
    Command->SetObjectField(TEXT("params"), Params);
    const auto Body = MakeShared<FJsonObject>();
    Body->SetStringField(TEXT("schema"), TEXT("rdbg.ai-command.v1"));
    Body->SetStringField(TEXT("requestId"), FGuid::NewGuid().ToString());
    Body->SetStringField(TEXT("summary"), Action);
    Body->SetArrayField(TEXT("commands"), {MakeShared<FJsonValueObject>(Command)});
    SendWorldRequest(TEXT("/api/execute"), Body, TEXT("Scientific command complete"), true);
}

void UREWorldManagerSubsystem::SendWorldRequest(const FString& Route, const TSharedRef<FJsonObject>& Body, const FString& SuccessMessage, bool bRefresh)
{
    if (bRequestPending) return;
    auto* GI = GetWorld()->GetGameInstance();
    auto* Bridge = GI ? GI->GetSubsystem<UREScientificBridgeSubsystem>() : nullptr;
    if (!Bridge) return;
    FString Json;
    FJsonSerializer::Serialize(Body, TJsonWriterFactory<>::Create(&Json));
    bRequestPending = true;
    Status = TEXT("Waiting for scientific backend...");
    Bridge->PostJson(bRefresh ? Route + TEXT("?adapter=unreal") : Route, Json, FREScientificResponseDelegate::CreateWeakLambda(this,
        [this, SuccessMessage, bRefresh](bool bOk, const FString& Response)
        {
            bRequestPending = false;
            const auto Result = ParseObject(Response);
            if (!bOk || !Result)
            {
                Status = TEXT("Could not reach the scientific backend.");
                if (Result) Result->TryGetStringField(TEXT("error"), Status);
                return;
            }

            FString Message = SuccessMessage;
            FString Filename;
            if (Result->TryGetStringField(TEXT("filename"), Filename)) Message += TEXT("  ") + Filename;
            const TArray<TSharedPtr<FJsonValue>>* Commands = nullptr;
            if (Result->TryGetArrayField(TEXT("results"), Commands))
                for (const auto& Value : *Commands)
                {
                    const auto Command = Value->AsObject();
                    if (Command && Command->GetStringField(TEXT("status")) == TEXT("failed"))
                    {
                        Message = Command->GetStringField(TEXT("error"));
                        break;
                    }
                }

            if (bRefresh)
            {
                const TSharedPtr<FJsonObject>* State = nullptr;
                if (!Result->TryGetObjectField(TEXT("unrealWorld"), State) || !SyncFromUnrealAdapter(**State))
                {
                    Status = TEXT("Backend updated. Could not read the viewport snapshot.");
                    return;
                }
                if (Commands) LoadSimulationPlaybackJson(Response);
            }
            Status = Message;
        }));
}
