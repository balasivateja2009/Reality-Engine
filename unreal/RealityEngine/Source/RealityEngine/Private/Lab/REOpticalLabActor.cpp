#include "Lab/REOpticalLabActor.h"
#include "Core/REScientificBridgeSubsystem.h"
#include "Core/REWorldTypes.h"
#include "DrawDebugHelpers.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Engine/GameInstance.h"

void AREOpticalLabActor::RunOpticalBenchRayTrace()
{
    if (auto* GI = GetGameInstance()) if (auto* B = GI->GetSubsystem<UREScientificBridgeSubsystem>())
    {
        B->RequestOpticalBenchTrace(FREScientificResponseDelegate::CreateLambda([this](bool bOk, const FString& Resp)
        {
            if (!bOk) return;
            TracedRaysCm.Reset();
            TSharedPtr<FJsonObject> Root;
            TSharedRef<TJsonReader<>> R = TJsonReaderFactory<>::Create(Resp);
            if (!FJsonSerializer::Deserialize(R, Root) || !Root.IsValid()) return;
            const TArray<TSharedPtr<FJsonValue>>* Rays = nullptr;
            if (!Root->TryGetArrayField(TEXT("rays"), Rays)) return;
            for (const auto& RayVal : *Rays)
            {
                const TArray<TSharedPtr<FJsonValue>>* Pts = nullptr;
                if (!RayVal->AsObject().IsValid() || !RayVal->AsObject()->TryGetArrayField(TEXT("pointsXY"), Pts)) continue;
                TArray<FVector> Path;
                for (const auto& PVal : *Pts)
                {
                    const TArray<TSharedPtr<FJsonValue>>* XY = nullptr;
                    if (PVal->TryGetArray(XY) && XY->Num() == 2)
                        Path.Add(RECoords::MetersYUpToUnrealCm(FVector((*XY)[0]->AsNumber(), 1.05 + (*XY)[1]->AsNumber(), 0.0)));
                }
                if (Path.Num() >= 2) TracedRaysCm.Add(MoveTemp(Path));
            }
        }));
    }
}

void AREOpticalLabActor::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    if (UWorld* W = GetWorld())
    {
        for (const auto& Path : TracedRaysCm)
            for (int32 i = 1; i < Path.Num(); ++i)
                DrawDebugLine(W, Path[i - 1], Path[i], FColor(0xF8, 0x71, 0x71), false, -1.0f, 0, 2.0f);
    }
}
