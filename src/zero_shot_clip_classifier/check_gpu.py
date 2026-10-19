import torch

print("PyTorch", torch.__version__)
print("CUDA AVAILABLE", torch.cuda.is_available())


if torch.cuda.is_available():
    print("GPU: ", torch.cuda.get_device_name(0))
    x = torch.ones(3, device="cuda") * 2
    print("GPU match works", x.tolist())